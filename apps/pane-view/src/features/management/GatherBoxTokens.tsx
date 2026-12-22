import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCopyToClipboard } from "@/hooks/use-copy-to-clipboard";
import type { GatherBoxToken } from "./management-contract";
import {
  useCreateGatherBoxTokenMutation,
  useDeleteGatherBoxTokenMutation,
  useGatherBoxTokensQuery,
} from "./management-queries";

/** Creates and deletes the tokens Gather Box connects with. */
export function GatherBoxTokens() {
  const tokensQuery = useGatherBoxTokensQuery();
  const createMutation = useCreateGatherBoxTokenMutation();
  const deleteMutation = useDeleteGatherBoxTokenMutation();
  const [name, setName] = useState("");
  const tokens = tokensQuery.data ?? [];
  const created = createMutation.data;
  const error = tokensQuery.error ?? createMutation.error ?? deleteMutation.error;

  const handleCreate = (event: FormEvent) => {
    event.preventDefault();
    createMutation.mutate(name, { onSuccess: () => setName("") });
  };

  const handleDelete = (token: GatherBoxToken) => {
    if (!window.confirm(`Delete "${token.name}"? The browser that uses it is disconnected.`)) {
      return;
    }

    deleteMutation.mutate(token.id, {
      onSuccess: () => {
        if (created?.id === token.id) createMutation.reset();
      },
    });
  };

  return (
    <section
      aria-labelledby="gather-box-tokens"
      className="space-y-3 rounded-xl bg-card p-4 shadow-surface"
    >
      <div>
        <h2 className="text-sm font-semibold" id="gather-box-tokens">
          Gather Box tokens
        </h2>
        <p className="text-sm text-muted-foreground">
          A token lets Gather Box add to To archive and mark links archived, and nothing else.
        </p>
      </div>

      {tokens.length > 0 ? (
        <ul className="divide-y divide-border">
          {tokens.map((token) => (
            <li className="flex items-center justify-between gap-3 py-2" key={token.id}>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{token.name}</p>
                <p className="text-xs text-muted-foreground">{describeUse(token)}</p>
              </div>
              <Button
                aria-label={`Delete ${token.name}`}
                disabled={deleteMutation.isPending}
                onClick={() => handleDelete(token)}
                size="sm"
                type="button"
                variant="outline"
              >
                Delete
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      {created ? <CreatedToken key={created.id} name={created.name} token={created.token} /> : null}

      <form className="flex gap-2" onSubmit={handleCreate}>
        <Input
          aria-label="Token name"
          className="max-w-64"
          maxLength={100}
          onChange={(event) => setName(event.target.value)}
          placeholder="Name, such as Laptop"
          value={name}
        />
        <Button
          disabled={createMutation.isPending || name.trim() === ""}
          type="submit"
          variant="outline"
        >
          Create token
        </Button>
      </form>

      {error ? <p className="text-sm text-destructive">{error.message}</p> : null}
    </section>
  );
}

function CreatedToken({ name, token }: { name: string; token: string }) {
  const { copy, status } = useCopyToClipboard();

  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      <p className="text-sm">
        Paste this into Gather Box&rsquo;s settings now. It won&rsquo;t be shown again.
      </p>
      <div className="flex gap-2">
        <Input
          aria-label={`Token for ${name}`}
          className="font-mono"
          onFocus={(event) => event.target.select()}
          readOnly
          value={token}
        />
        <Button onClick={() => copy(token)} type="button" variant="outline">
          {status === "copied" ? "Copied" : "Copy"}
        </Button>
      </div>
      {status === "failed" ? (
        <p className="text-sm text-destructive">Copying failed. Select the token and copy it.</p>
      ) : null}
    </div>
  );
}

function describeUse(token: GatherBoxToken): string {
  return token.lastUsedAt
    ? `Last used ${new Date(token.lastUsedAt).toLocaleString()}`
    : `Not used yet, created ${new Date(token.createdAt).toLocaleString()}`;
}
