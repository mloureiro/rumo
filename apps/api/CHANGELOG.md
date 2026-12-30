# Changelog

## 0.0.0

Not released

- A create sent again with the same id is answered as a success instead of `conflict`: the task, fork, schedule, epic or project made the first time comes back, nothing is written and no client is told to reload. An id taken by a task of another parent, fork source or schedule, or by an epic of another project or task, is still a `conflict`.
