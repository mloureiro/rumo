# Changelog

## 0.0.0

Not released

- A message sent again with the same `noteId`, by `tasks/reply`, `tasks/send`, `tasks/stop` or the machine commands `reply`, `send`, `stop`, `add-note` and `wake`, is written once: the repeat answers as a success with the task as it is now, and nothing is written, moved, resumed or stopped. An id taken by a note of another task or another author is a `conflict`.
- A create sent again with the same id is answered as a success instead of `conflict`: the task, fork, schedule, epic or project made the first time comes back, nothing is written and no client is told to reload. An id taken by a task of another parent, fork source or schedule, or by an epic of another project or task, is still a `conflict`.
