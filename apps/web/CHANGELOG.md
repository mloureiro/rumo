# Changelog

## 1.0.0

Not released. The web part is complete for its first release when this section is moved above `0.0.0` by the steps
below.

The browser client is the one client for the API: a board with Backlog, Todo, Waiting, Running, Needs me and Done
columns, the task page with its transcript and action panel, New task, Schedules, Closed, Settings, and the project
filter and sidebar. It seals and opens every value in the browser with the keys the passphrase unlocks, keeps those
keys non-extractable in a per-server IndexedDB database, and signs each request when the server asks for it.

One client reaches several servers. Each server in the list has its own sign-in, keys, drafts and cache under its own
namespace, the board shows one server or several together with each card naming its server, and the sidebar lists the
projects of every server. The server list (name and address, nothing else) is the one item kept in `localStorage`
outside a server namespace. The Servers dialog adds, tests, renames and removes entries; removing one deletes its whole
namespace.

The board and the List keep themselves up to date without a page reload, and say when they last read the server: in the
header, or above the page on a phone. When that read failed, or none has worked for half a minute, a notice says so and
gives the time of the cards on screen. A server that is slow or busy with many changes no longer holds the board back. A
machine whose worker reports a stop, or is back, shows within 15 s, also while a task is running.

A task in Needs me is answered from its row in the List: the panel under the row shows what the agent asked or last
said, with the reply box and the task's actions.

A card and a row in Needs me keep saying the failure or the open question after a later note, and a question sent with no
text for the card says "Waits for your answer" instead of "The question cannot be read".

A task is made once, however many times its draft is sent. A second Create task after a lost answer, also after closing
the dialog or reloading the page, gets the first task. When that try made the task and the draft changed since, the
dialog says so and keeps the text. Create task ends on the server's answer, without waiting for the board, and gives up
after 20 seconds with a line that says the task may exist.

A message is written once, however many times it is sent. Sending it again after a lost answer, also after closing the
box or reloading the page, adds no second note. When the conversation shows that it arrived, the box empties. A message
gives up after 20 seconds, and its line says that it may have been sent.

Fork works the same way: its draft keeps one id until the fork is made. New epic, New project and the two forms of the
set-up guide send one id for as long as they are open, so a second click after a lost answer makes nothing twice. These
creates also give up after 20 seconds, and none of them waits for the board to reload.

Settings › Task defaults sets the model and the effort a new task or schedule gets when they are left at Default, and a
project's page sets its own. A pick is saved at once. The account export carries these values. New task names what
Default writes and can leave one task to Claude Code, and an empty model or effort reads Claude Code default.

It declares contract level 1 and the sealing package it was built with, and states clearly when a server is too old or
too new. The build writes `dist/version.json` with the part version and the contract level.

Settings › Updates shows and starts updates of a server that runs on a Mac, of the server or of the browser client
alone, and an open tab says when a new version of its page is ready. Nothing reloads by itself.

Release steps for `web-v1.0.0`:

1. Set `version` in `apps/web/package.json` and `PART_VERSION` in `apps/web/src/version.ts` to `1.0.0`, and update
   `test/version.test.ts`.
2. Run `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test` at the root.
3. Run `pnpm --filter @agent-board/web build`, then `pnpm --filter @agent-board/web release:check 1.0.0`. It refuses to
   pass while the versions, the heading above or `dist/version.json` disagree.
4. Remove `apps/web/dist`, merge, and run `pnpm release:tags --dry-run`, then `pnpm release:tags` on `main` to create
   the annotated tag `web-v1.0.0`.

## 0.0.0

Not released
