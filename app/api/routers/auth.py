"""Signing in and out, and who is here."""

from __future__ import annotations

from fastapi import APIRouter, Request, Response
from sqlalchemy import select

from ... import capabilities, db
from ...audit.batch import batch
from ...auth import cookies, factors, keycheck, passkeys, ratelimit, service, unlock
from ...auth import devices as device_service
from ...auth import sessions as session_service

# `from ...db import engine` would bind the object at import time. The test
# harness rebuilds the engine per test and reloads app.db, so this module kept
# a handle on the previous test's database and wrote every login attempt there
# -- which is why no TestClient test could ever observe rate limiting.
from ...errors import Unauthorized
from ...models import BatchKind, User
from ...schemas import (
    PasskeyStateOut,
    PresenceOut,
    Recovered,
    RecoverWithCode,
    SignIn,
    SignInState,
    SignInWithDeviceUnlock,
    SignInWithPasskey,
    SubmitCode,
    SubmitRecoveryCode,
    SubmitSecondStepPasskey,
    UserOut,
)
from ...services import profile as profile_service
from ..deps import CurrentUser, SessionDep, client_ip, device_cookie

router = APIRouter(tags=["auth"])

#: The desktop's way back in after a forgotten password (#320): its own router,
#: so a deployment where recovery codes stand in for an authenticator instead
#: leaves it out whole (`app.capabilities`).
recovery_router = APIRouter(tags=["auth"])

#: The desktop shell's sign-in after a biometric prompt (#432): its own
#: router, left out whole on a server (`app.capabilities.device_unlock`).
unlock_router = APIRouter(tags=["auth"])

#: The half-finished sign-in. Named and written by `auth/cookies.py`, which
#: owns the names and the flags of all three of this app's cookies -- there is
#: nothing to clean up here if the browser walks away.
PENDING_MAX_AGE = cookies.PENDING_MAX_AGE


@router.post("/session", response_model=SignInState)
def sign_in(
    body: SignIn, request: Request, response: Response, session: SessionDep
) -> SignInState:
    user = service.check_password(
        session,
        db.engine,
        email=body.email,
        password=body.password,
        ip=client_ip(request),
        device_cookie=device_cookie(request),
    )

    trusted = device_service.is_trusted(session, user, device_cookie(request))
    locked = keycheck.locked_by_key(user)
    # A trusted browser skips the second step, and an account whose second
    # factors a reset cleared has no second step to skip to (#284). The reset
    # revoked every trusted browser; this is the second line, so trust can
    # never stand in for a factor the account no longer has. Cleared is asked
    # of `factors`, never read off a NULL `totp_secret`, which a passkey-only
    # account (#456) also has.
    #
    # Nor for one the server can no longer check (#287). The trust was earned
    # with an authenticator this key cannot open, and letting it through
    # would sign the member in on the password alone and never tell them:
    # they would stay in recovery mode, unable to pass a step-up, until the
    # thirty days ran out. So the half-finished sign-in it is, and this
    # answer tells them.
    # None of this on the desktop, where the password is the only factor and
    # this is the whole sign-in (#320).
    second = capabilities.second_factor()
    cleared = second and factors.cleared(session, user)
    if second and (trusted is None or cleared or locked):
        # The browser has not passed a second factor recently. Hold the
        # half-finished sign-in in a sealed cookie and ask for one.
        # A row, not just a sealed cookie. The sealed value alone was a bearer
        # token: replayable, and portable to any browser.
        cookies.set_pending(
            response,
            request,
            session_service.issue_pending(session, user, seconds=PENDING_MAX_AGE),
        )
        # In recovery mode the answer says so already (#287), and the screen
        # asks for a recovery code -- or the passkey, when there is one --
        # without first asking for a code that cannot work. The password has
        # just been proven, so this tells the caller nothing the code step's
        # refusal would not; that refusal stays, as the second line for a
        # client that never read this.
        return SignInState(
            authenticated=False,
            needs_code=True,
            key_replaced=locked,
            detail=service.KEY_REPLACED if locked else None,
            second_steps=_second_steps(session, user, request, locked=locked),
        )

    result = service.complete_sign_in(
        session,
        user,
        trust_this_browser=False,
        device_cookie=device_cookie(request),
        ip=client_ip(request),
        user_agent=request.headers.get("user-agent"),
    )
    cookies.set_session(response, request, result.session_value)
    return SignInState(authenticated=True, user=UserOut.model_validate(user))


def _second_steps(session, user: User, request: Request, *, locked: bool) -> list[str]:
    """What this member can give as the second step, most preferred first
    (#456): "passkey" when they have one that works here and this instance
    offers passkeys, "code" when they have an authenticator this key opens.
    Empty for an account a reset cleared. Said only after the right password.
    """
    steps = []
    if passkeys.usable_for(session, user) and passkeys.state(request).available:
        steps.append("passkey")
    if user.totp_secret is not None and not locked:
        steps.append("code")
    return steps


@router.get("/session/passkey/state", response_model=PasskeyStateOut)
def passkey_state(request: Request) -> PasskeyStateOut:
    """Whether this instance may offer passkeys to this browser, and if not,
    why. Asked before anyone signs in, so it names nothing about any account:
    only how the server is configured and how this request reached it. See
    `app/auth/passkeys.py`.
    """
    found = passkeys.state(request)
    return PasskeyStateOut(
        available=found.available,
        reason=found.reason.value if found.reason else None,
        detail=found.detail,
        address=found.address,
    )


@router.post("/session/code", response_model=SignInState)
def submit_code(
    body: SubmitCode, request: Request, response: Response, session: SessionDep
) -> SignInState:
    pending = cookies.pending_value(request)
    # Recovery mode (#287), before the claim: no code from the authenticator
    # can be right, so none is tried and the half-finished sign-in is left for
    # the recovery code the refusal sends them to.
    waiting_id = session_service.peek_pending(session, pending)
    waiting = session.get(User, waiting_id) if waiting_id else None
    if waiting is not None and waiting.disabled_at is None:
        # No authenticator at all -- passkey-only by choice, or cleared by a
        # reset (#456, #284): said before the claim too, so the half-finished
        # sign-in survives for the passkey or the recovery code.
        service.refuse_without_authenticator(session, waiting)
        service.refuse_a_replaced_key(waiting)

    # Claiming spends it, whether or not the code below turns out to be right --
    # so a stolen cookie is worth one attempt, not five minutes of them.
    user_id = session_service.claim_pending(db.engine, pending)
    user = session.get(User, user_id) if user_id else None
    if user is None or user.disabled_at is not None:
        raise Unauthorized("start again from the sign-in page", code="auth.start_again")

    service.check_code(session, db.engine, user, body.code, ip=client_ip(request))
    result = service.complete_sign_in(
        session,
        user,
        trust_this_browser=body.trust_this_browser,
        device_cookie=device_cookie(request),
        ip=client_ip(request),
        user_agent=request.headers.get("user-agent"),
    )
    cookies.set_session(response, request, result.session_value)
    if result.device_value:
        cookies.set_device(response, request, result.device_value)
    cookies.clear_pending(response, request)
    return SignInState(authenticated=True, user=UserOut.model_validate(user))


@router.post("/session/recovery", response_model=SignInState)
def submit_recovery_code(
    body: SubmitRecoveryCode, request: Request, response: Response, session: SessionDep
) -> SignInState:
    """The way back in when the authenticator is gone.

    Same door as the code: the password has already been checked, so this stands
    in for the second factor and nothing else. Redeeming a code revokes every
    session and every trusted browser, and this browser is deliberately *not*
    trusted afterwards -- somebody who has just lost their phone should be asked
    for a factor again, not handed thirty days. Every live agent key is revoked
    too, and the answer says how many (#210).

    In recovery mode -- the server's key cannot open this member's
    authenticator (#287) -- the answer also carries a `reenrolment_grant`, so
    setting up a new authenticator does not cost a second recovery code. So
    does the answer to a member whose only second step is a passkey (#464).
    """
    user_id = session_service.claim_pending(db.engine, cookies.pending_value(request))
    user = session.get(User, user_id) if user_id else None
    if user is None or user.disabled_at is not None:
        raise Unauthorized("start again from the sign-in page", code="auth.start_again")

    with batch(session, kind=BatchKind.admin, actor_id=user.id):
        keys_revoked = service.redeem_recovery_code(
            session, db.engine, user, body.code, ip=client_ip(request)
        )

    result = service.complete_sign_in(
        session,
        user,
        trust_this_browser=False,
        device_cookie=None,
        ip=client_ip(request),
        user_agent=request.headers.get("user-agent"),
    )
    cookies.set_session(response, request, result.session_value)
    cookies.clear_pending(response, request)
    grant = reason = None
    if keycheck.locked_by_key(user):
        reason = "key_replaced"
        grant = profile_service.grant_key_recovery(user, session_value=result.session_value)
    elif factors.passkey_only(session, user):
        reason = "passkey_only"
        grant = profile_service.grant_second_step(user, session_value=result.session_value)
    return SignInState(
        authenticated=True,
        user=UserOut.model_validate(user),
        keys_revoked=keys_revoked,
        reenrolment_grant=grant,
        reenrolment_reason=reason,
        # Left alone by decision (#47, decision 1), and counted so the screen
        # can say so rather than leave a passkey on a lost phone to be found.
        passkeys_live=passkeys.usable_count(session, user),
    )


@router.post("/session/second-step/options")
def second_step_options(request: Request, session: SessionDep) -> dict:
    """Options for a passkey as the second step after the password (#456).

    Read off the half-finished sign-in this browser holds, which is peeked at
    and not spent: the passkey's own answer spends it. The options list that
    member's passkeys, so the browser offers only theirs -- the password has
    been proven, so naming them tells nobody anything.
    """
    waiting_id = session_service.peek_pending(session, cookies.pending_value(request))
    user = session.get(User, waiting_id) if waiting_id else None
    if user is None or user.disabled_at is not None:
        raise Unauthorized("start again from the sign-in page", code="auth.start_again")
    return passkeys.member_options(session, request, user, purpose=passkeys.SECOND_STEP)


@router.post("/session/second-step", response_model=SignInState)
def second_step_passkey(
    body: SubmitSecondStepPasskey, request: Request, response: Response, session: SessionDep
) -> SignInState:
    """Finish a password sign-in with a passkey in place of the code (#456).

    The same door as `/session/code`: the half-finished sign-in is claimed
    first and spent whatever follows, and the assertion has to be by one of
    that member's own passkeys, with user verification, answering the
    challenge `second_step_options` issued to them. Counted under the
    passkey's own rate-limit budget. A trusted browser may be asked for, as a
    code earns one.
    """
    passkeys.refuse_unless_available(request)
    user_id = session_service.claim_pending(db.engine, cookies.pending_value(request))
    user = session.get(User, user_id) if user_id else None
    if user is None or user.disabled_at is not None:
        raise Unauthorized("start again from the sign-in page", code="auth.start_again")
    held = ratelimit.reserve(
        db.engine, email_canonical=user.email_canonical, ip=client_ip(request), kind=passkeys.RATE_KIND
    )
    passkey = passkeys.check_member(
        session, db.engine, request, user, credential=body.credential, purpose=passkeys.SECOND_STEP
    )
    if passkey is None:
        raise Unauthorized(passkeys.REFUSED, code="passkey.refused")
    ratelimit.release(db.engine, held)
    result = service.complete_sign_in(
        session,
        user,
        trust_this_browser=body.trust_this_browser,
        device_cookie=device_cookie(request),
        ip=client_ip(request),
        user_agent=request.headers.get("user-agent"),
    )
    cookies.set_session(response, request, result.session_value)
    if result.device_value:
        cookies.set_device(response, request, result.device_value)
    cookies.clear_pending(response, request)
    return SignInState(authenticated=True, user=UserOut.model_validate(user), passkey_id=passkey.id)


@router.post("/session/passkey/options")
def passkey_sign_in_options(request: Request, session: SessionDep) -> dict:
    """The options for `navigator.credentials.get()`: a fresh challenge.

    Asked before anyone is known, so it says nothing about any account: no
    `allowCredentials`, because the passkeys are discoverable. Refused with
    the reason where passkeys are not available (`GET
    /session/passkey/state`), which the sign-in screen asks first.
    """
    return passkeys.sign_in_options(session, request)


@router.post("/session/passkey", response_model=SignInState)
def sign_in_with_passkey(
    body: SignInWithPasskey, request: Request, response: Response, session: SessionDep
) -> SignInState:
    """Sign in with a passkey. A verified assertion with user verification is
    both factors, so there is no code step and no trusted-device row (#47 §2).

    A half-finished password sign-in this browser may hold is left as it is:
    it expires on its own, and a passkey says nothing about it.

    In recovery mode after a replaced key (#287) this still works -- a passkey
    was never sealed with `secret.key` -- and the shell then asks for the new
    authenticator as it does after any sign-in in that state.
    """
    user, passkey = passkeys.verify_sign_in(
        session, db.engine, request, credential=body.credential, ip=client_ip(request)
    )
    result = service.complete_sign_in(
        session,
        user,
        trust_this_browser=False,
        device_cookie=device_cookie(request),
        ip=client_ip(request),
        user_agent=request.headers.get("user-agent"),
    )
    cookies.set_session(response, request, result.session_value)
    return SignInState(authenticated=True, user=UserOut.model_validate(user), passkey_id=passkey.id)


@unlock_router.post("/session/device-unlock", response_model=SignInState)
def sign_in_with_device_unlock(
    body: SignInWithDeviceUnlock, request: Request, response: Response, session: SessionDep
) -> SignInState:
    """Sign in with the secret the shell holds, after Touch ID (#432).

    The whole sign-in on the desktop, as the password is: no code step and no
    trusted device. The shell sends this itself, from its own process, before
    the window loads, so the window boots already signed in; a cancelled
    prompt sends nothing and the window opens on the password screen. The
    attempt is recorded like a password sign-in (`unlock.check`).
    """
    user = unlock.check(session, db.engine, secret=body.secret, ip=client_ip(request))
    result = service.complete_sign_in(
        session,
        user,
        trust_this_browser=False,
        device_cookie=device_cookie(request),
        ip=client_ip(request),
        user_agent=request.headers.get("user-agent"),
    )
    cookies.set_session(response, request, result.session_value)
    return SignInState(authenticated=True, user=UserOut.model_validate(user))


@router.delete("/session", status_code=204)
def sign_out(request: Request, response: Response, session: SessionDep, user: CurrentUser) -> None:
    value = cookies.session_value(request)
    if value:
        session_service.revoke(session, value)
    cookies.clear_session(response, request)


@router.get("/me", response_model=UserOut)
def me(user: CurrentUser) -> UserOut:
    return UserOut.model_validate(user)


@router.get("/presence", response_model=PresenceOut)
def presence(session: SessionDep, user: CurrentUser) -> PresenceOut:
    """Who else is here right now.

    Read off ``sessions.last_seen_at``, which every request already keeps
    roughly current -- no extra bookkeeping, and nothing to clean up.
    """
    online_ids = session_service.online_users(session)
    if not online_ids:
        return PresenceOut(online=[])

    # Only people you share a household with. This is the one authenticated
    # route with nothing else scoping it, and it renders email addresses --
    # so unscoped it told any member who else uses the instance.
    from ...models import HouseholdMember

    mine = select(HouseholdMember.household_id).where(HouseholdMember.user_id == user.id)
    visible = select(HouseholdMember.user_id).where(HouseholdMember.household_id.in_(mine))
    rows = session.execute(
        select(User).where(
            User.id.in_(online_ids),
            # Yourself always: somebody in no household yet should see "only
            # you", not an empty list that looks like the feature is broken.
            (User.id.in_(visible)) | (User.id == user.id),
        )
    ).scalars().all()
    return PresenceOut(online=[UserOut.model_validate(row) for row in rows])


@recovery_router.post("/session/recover", response_model=Recovered)
def recover_with_code(
    body: RecoverWithCode, request: Request, response: Response, session: SessionDep
) -> Recovered:
    """Replace a forgotten password with the recovery code, and sign in.

    The code is spent, every other session and trusted browser ends, and a new
    code is shown once -- the person has just used the only one they had.
    """
    user, matched = service.check_recovery_code_for_password(
        session,
        db.engine,
        email=body.email,
        code=body.code,
        new_password=body.new_password,
        ip=client_ip(request),
    )
    with batch(session, kind=BatchKind.manual, actor_id=user.id):
        service.replace_password_with_recovery_code(session, user, matched, body.new_password)
        (fresh,) = profile_service.replace_recovery_codes(session, user)
    result = service.complete_sign_in(
        session,
        user,
        trust_this_browser=False,
        device_cookie=device_cookie(request),
        ip=client_ip(request),
        user_agent=request.headers.get("user-agent"),
    )
    cookies.set_session(response, request, result.session_value)
    return Recovered(user=UserOut.model_validate(user), recovery_code=fresh)
