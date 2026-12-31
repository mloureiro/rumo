# Changelog

## 0.0.0

Not released

- A default model and effort can be set for the account and for each project, by `run-defaults/get` and `run-defaults/set`; the project's wins one field at a time. A new task or schedule that names none takes it, `rumo add` and `rumo schedule` included; an occurrence and a fork copy their schedule or parent as before, and no existing row changes. An account export and import keep the defaults.
- In Needs me, `lastNote` of a task list item is the open question, else the failure or the agent's message: the owner's later note, a priority change, a started follow-up or a move out of a run no longer takes its place.
- Run now, Pause and Resume on a feed reach the machine at once instead of on its next regular check.
- A backup no longer fails after a client left in the middle of a write: `hold` stops counting a request whose client left.
- A stop with a message, by `tasks/stop` or the machine command `stop`, on a waiting task or on a queued resume stores the message and queues the task to resume with it, where it moved the task and dropped the message.
- An epic made from a task keeps that task as its root: `epics/list` answers `rootTaskId` when asked with `withRoot`, and an account export and import keep it. The root can leave the epic, move to another project or be deleted as before, and the epic then has none. An epic made before this, or with no task, has none.
- A message sent again with the same `noteId`, by `tasks/reply`, `tasks/send`, `tasks/stop` or the machine commands `reply`, `send`, `stop`, `add-note` and `wake`, is written once: the repeat answers as a success with the task as it is now, and nothing is written, moved, resumed or stopped. An id taken by a note of another task or another author is a `conflict`.
- A create sent again with the same id is answered as a success instead of `conflict`: the task, fork, schedule, epic or project made the first time comes back, nothing is written and no client is told to reload. An id taken by a task of another parent, fork source or schedule, or by an epic of another project or task, is still a `conflict`.
