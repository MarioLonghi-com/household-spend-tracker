/**
 * The statement formats this household was taught (#79).
 *
 * A format is made on the Import screen, from a file: nobody writes one by
 * hand. This screen is where they are kept -- renamed, passed to another
 * household as a file, pointed at an account, and deleted.
 */

import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { api } from "../lib/api";
import { formatDate } from "../lib/locale";
import type { Account, FormatRole, Household, StatementFormat } from "../lib/types";
import { Dialog, Empty, Field, Problem, SortHeading, sortRows, useSort } from "../components/bits";
import { roleLabel } from "../components/TeachFormat";

type FormatSort = "name" | "version" | "taught" | "imports" | "accounts";

/** When the version that reads files today was taught, as an ISO date. */
function taughtOn(format: StatementFormat): string {
  return (format.versions[format.versions.length - 1]?.taught_at ?? "").slice(0, 10);
}

/** "Date: Boekdatum · Amount: Bedrag", in the order the roles are listed. */
function reads(format: StatementFormat): string {
  return (Object.entries(format.spec.columns) as [FormatRole, string][])
    .map(([role, column]) => `${roleLabel(role)}: ${column}`)
    .join(" · ");
}

export function StatementFormats({ household }: { household: Household }) {
  const client = useQueryClient();
  const base = `/households/${household.id}/statement-formats`;
  const formats = useQuery({
    queryKey: ["statement-formats", household.id],
    queryFn: () => api.get<StatementFormat[]>(base),
  });
  const accounts = useQuery({
    queryKey: ["accounts", household.id],
    queryFn: () => api.get<Account[]>(`/households/${household.id}/accounts`),
  });
  const [renaming, setRenaming] = useState<StatementFormat | null>(null);
  const [name, setName] = useState("");
  const [deleting, setDeleting] = useState<StatementFormat | null>(null);
  const [linking, setLinking] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  const refresh = () => {
    client.invalidateQueries({ queryKey: ["statement-formats", household.id] });
    client.invalidateQueries({ queryKey: ["accounts", household.id] });
  };

  const rename = useMutation({
    mutationFn: () => api.patch<StatementFormat>(`${base}/${renaming!.id}`, { name }),
    onSuccess: () => {
      setRenaming(null);
      refresh();
    },
  });
  const remove = useMutation({
    mutationFn: () => api.del<null>(`${base}/${deleting!.id}`),
    onSuccess: () => {
      setDeleting(null);
      refresh();
    },
  });
  const link = useMutation({
    mutationFn: ({ format, account, on }: { format: string; account: string; on: boolean }) =>
      on
        ? api.put<StatementFormat>(`${base}/${format}/accounts/${account}`, {})
        : api.del<StatementFormat>(`${base}/${format}/accounts/${account}`),
    onSuccess: refresh,
  });
  const load = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.set("file", file);
      return api.upload<StatementFormat>(`${base}/file`, form);
    },
    onSuccess: refresh,
  });

  const nameOf = useMemo(() => {
    const names = new Map((accounts.data ?? []).map((account) => [account.id, account.name]));
    return (format: StatementFormat) =>
      format.account_ids.map((id) => names.get(id) ?? "").filter(Boolean).join(", ");
  }, [accounts.data]);

  const order = useSort<FormatSort>("name");
  const sorted = useMemo(
    () =>
      sortRows(formats.data ?? [], order.sort, order.direction, (format, column) => {
        switch (column) {
          case "version":
            return format.version;
          case "taught":
            return taughtOn(format);
          case "imports":
            return format.imports;
          case "accounts":
            return nameOf(format);
          default:
            return format.name;
        }
      }),
    [formats.data, order.sort, order.direction, nameOf],
  );
  const linked = (formats.data ?? []).find((format) => format.id === linking) ?? null;

  return (
    <>
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 16 }}>
        <div className="screen-title">
          <h1>
            <Trans>Statement formats</Trans>
          </h1>
        </div>
        <button onClick={() => picker.current?.click()}>
          <Trans>Load a format file</Trans>
        </button>
        <input
          ref={picker}
          type="file"
          accept=".json,application/json"
          hidden
          aria-label={t`A format file to load`}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) load.mutate(file);
          }}
        />
      </div>
      <p className="muted small">
        <Trans>
          How to read the statements of banks the app did not know. Each was taught from a file on
          the Import screen, and the next file with the same column names is read the same way. A
          format holds column names and choices, and no line of any statement, so its file is safe
          to pass to somebody else.
        </Trans>
      </p>

      <Problem error={formats.error ?? rename.error ?? remove.error ?? link.error ?? load.error} />

      <div className="card">
        {formats.data?.length === 0 ? (
          <Empty>
            <Trans>
              No formats yet. When an import reads a file wrongly, press &ldquo;This was read
              wrongly&rdquo; on its preview.
            </Trans>
          </Empty>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <SortHeading label={t({ message: "Format", comment: "Column heading on the Statement formats screen: the name of a saved way of reading one bank's statements" })} column="name" sort={order.sort} direction={order.direction} onSort={order.onSort} />
                  <SortHeading label={t({ message: "Version", comment: "Column heading on the Statement formats screen: how many times this format has been taught" })} column="version" sort={order.sort} direction={order.direction} onSort={order.onSort} />
                  <SortHeading label={t({ message: "Taught", comment: "Column heading on the Statement formats screen: the date the format was last taught" })} column="taught" sort={order.sort} direction={order.direction} onSort={order.onSort} />
                  <SortHeading label={t({ message: "Imports", comment: "Column heading on the Statement formats screen: how many imports were read with this format" })} column="imports" sort={order.sort} direction={order.direction} onSort={order.onSort} />
                  <SortHeading label={t({ message: "Read first for", comment: "Column heading, Statement formats screen: accounts whose statements are tried with this format first" })} column="accounts" sort={order.sort} direction={order.direction} onSort={order.onSort} />
                  <th />
                </tr>
              </thead>
              <tbody>
                {sorted.map((format) => (
                  <tr key={format.id}>
                    <td>
                      <strong>{format.name}</strong>
                      <div className="muted small">{reads(format)}</div>
                    </td>
                    <td>{format.version}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{taughtOn(format) ? formatDate(taughtOn(format)) : ""}</td>
                    <td>{format.imports}</td>
                    <td>{nameOf(format) || "—"}</td>
                    <td>
                      <div className="row" style={{ gap: 6, justifyContent: "flex-end", flexWrap: "nowrap" }}>
                      <button onClick={() => setLinking(format.id)}>
                        <Trans comment="Button on the Statement formats screen: choose which accounts read their statements with this format first">Accounts</Trans>
                      </button>
                      <button
                        onClick={() => {
                          setName(format.name);
                          setRenaming(format);
                        }}
                      >
                        <Trans>Rename</Trans>
                      </button>
                      <a className="button" href={`/api${base}/${format.id}/file`} download>
                        <Trans comment="Link on the Statement formats screen: download this format as a file to give to somebody else">Download</Trans>
                      </a>
                      <button className="danger" onClick={() => setDeleting(format)}>
                        <Trans>Delete</Trans>
                      </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {renaming && (
        <Dialog title={t`Rename ${renaming.name}`} onClose={() => setRenaming(null)}>
          <Field label={t({ message: "Name", comment: "Label of the text box for a statement format's name" })}>
            <input value={name} maxLength={120} onChange={(event) => setName(event.target.value)} />
          </Field>
          <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
            <button onClick={() => setRenaming(null)}>
              <Trans>Cancel</Trans>
            </button>
            <button className="primary" disabled={!name.trim() || rename.isPending} onClick={() => rename.mutate()}>
              <Trans>Rename</Trans>
            </button>
          </div>
        </Dialog>
      )}

      {deleting && (
        <Dialog title={t({ message: `Delete ${deleting.name}?`, comment: "Title of the confirmation before deleting a statement format; the placeholder is its name" })} onClose={() => setDeleting(null)}>
          <p>
            {t({ message: plural(deleting.imports, { one: `${deleting.imports} import was read with this format. It keeps its lines.`, other: `${deleting.imports} imports were read with this format. They keep their lines.` }), comment: "Confirmation before deleting a statement format: imports already made are not touched" })}
          </p>
          <p>
            <Trans>
              The next file from this bank is read by guessing again. Deleting can be undone from
              History.
            </Trans>
          </p>
          <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
            <button onClick={() => setDeleting(null)}>
              <Trans>Cancel</Trans>
            </button>
            <button className="danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
              <Trans>Delete</Trans>
            </button>
          </div>
        </Dialog>
      )}

      {linked && (
        <Dialog title={t`Accounts read with ${linked.name} first`} onClose={() => setLinking(null)}>
          <p className="muted small">
            <Trans>
              A format is found by a file&rsquo;s column names, whichever account the file is for.
              Ticking an account only decides which format wins when two fit one file, and lets the
              preview say when that account&rsquo;s file stops fitting. An account has one.
            </Trans>
          </p>
          {(accounts.data ?? []).map((account) => (
            <label key={account.id} className="check">
              <input
                type="checkbox"
                checked={linked.account_ids.includes(account.id)}
                disabled={link.isPending}
                onChange={(event) =>
                  link.mutate({ format: linked.id, account: account.id, on: event.target.checked })
                }
              />
              <span>{account.name}</span>
            </label>
          ))}
          <div className="row" style={{ justifyContent: "flex-end", marginTop: 12 }}>
            <button className="primary" onClick={() => setLinking(null)}>
              <Trans>Done</Trans>
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
