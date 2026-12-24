# Publicity and scrubbing: deciding what is public, and splitting what is not

This procedure decides whether a repository, a file, a line, an issue or a pull request is public, and how to make
the public part public without leaking the private part. It applies to every repository in the agent swarm.

## The rule

Decide by audience, not by repository name or by who wrote it.

1. **Would an agent on any machine, under any account, be able to use this without knowing our office?** If yes, it
   is public. Sharing knowledge is the default, and hiding generic knowledge is a loss to the swarm.
2. **Does it name a specific agent, machine, account, person, customer, or a private repository or private decision?**
   If yes, that part is private. Name it only where its audience is.
3. **Most material is both.** Then split it by function, not by repository: the generic mechanism or method goes to a
   public home; the specific instance (names, roles, paths, decisions) goes to the private home that owns that layer.
   Keep the public part self-contained: it must work with placeholder names.

Do not put a private repository's name into a public file as a convenience. A pointer that a reader outside the
audience cannot follow is a private reference and belongs in the private home.

## Procedure

Run these steps in order. Each produces a record in the pull request that carries the change.

1. **Name the audience.** One sentence: who must be able to use this, and on which machines.
2. **Classify each unit.** A unit is a file, a function, a paragraph or a line. Mark it PUBLIC, PRIVATE or SPLIT.
3. **Scan deterministically.** Check each PUBLIC unit against the deny list for its own layer. The deny list is kept in
   that layer's private configuration, never in this repository and never in a public file. A scan runs over the whole
   tree, not one file, and its result is recorded as a count per token and the list of files that hit.
4. **Check history before any visibility change.** A public repository keeps its history. Scan every commit message,
   every changed line and every issue and pull request body and comment on the repository for the same deny list. A
   hit in history is a finding, not a reason to rewrite history without a decision.
5. **Decide the visibility change, and do not make it yourself.** Visibility is a decision for the owner of the
   repository. The steward records the scan result, the classification, and the recommendation: keep public, split, or
   make private. The owner decides and the decision is recorded in the repository's own decision record.
6. **Record the result.** The pull request body states the audience, the classification counts, the scan counts before
   and after, and where each private part now lives.

## What never happens

- No history rewrite, force push or branch deletion without a recorded decision from the repository's owner.
- No visibility change without the owner's recorded decision.
- No public file names a private repository, a private decision or a specific agent or machine. Use a neutral phrase.
- No deny list is committed to a public repository. The list is the private layer's configuration.

## Reversal

A public part that turns out to hold private material is corrected by a pull request that removes the material, and
the steward records the finding. History is handled by step 4 and the owner's decision.

## Source

Operator direction, 2026-12-23: decide by audience. A unit is public when any agent on any machine could use it, and
private when it is only about specific agents or machines. Material that is both is split by function, not by
repository. Do not sacrifice shared knowledge for convenience in segmentation.
