# Changelog

## 0.0.0

Not released

- A reply and the end of a run that the server did not answer are kept, sealed, in the profile's state folder and delivered when it answers again, by the run or by the next dispatch tick. A finished run no longer shows as "The worker is no longer running." after an outage, and a kept message is dropped after 14 days. The next run also gets what the owner wrote before a late reply.
- The end of a run is reported before its automatic title is written, so a shutdown or a pause no longer waits for the title and a finished task leaves Running at once. A pause drops the title and the next run writes it.
- `rumo stop` with a text says that the agent resumes with it when the server queues the task in Todo, and the help of the text says the same.
- A watch event is one note: it carries its own id to `wake` and `add-note` when the server advertises `message-note-id`, so an event sent again after a lost answer is not written twice. Several pending events of a waiting task are a note each instead of one joined note, and a resumed run does not hand its agent an event that its prompt already has. `rumo comment`, `polish`, `reply`, `send` and `stop` with a text, run again within 10 minutes of a try that got no answer, are written once on such a server, and the command says when a message may have been written.
- `rumo add`, run again within 10 minutes of a try that got no answer, is one card: it sends the same task id and says that it repeats. When the card has moved past Todo by then, it names the status. A refused repeat, of an add or of a message, keeps the id of the earlier try.
- The listener and `rumo events` keep a quiet event stream open: a ping from the server counts as traffic, so only a stream with no bytes for 75 s is opened again. A quiet machine no longer ticks every 76 s, and `rumo events` no longer prints a reconnecting line on a quiet board.
- Against a server that announces `engines`, a dispatch tick skips a task whose engine this machine does not report and claims the rest with the list of engines it can run, and a worker that is handed a task of an engine it lacks fails the start with "<Engine> is not installed on <machine>.". The machine catalog lists the machine's engines with their versions. Against an older server the tick sends nothing new and every task runs on Claude Code.
