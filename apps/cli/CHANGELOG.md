# Changelog

## 0.0.0

Not released

- A watch event is one note: it carries its own id to `wake` and `add-note` when the server advertises `message-note-id`, so an event sent again after a lost answer is not written twice. Several pending events of a waiting task are a note each instead of one joined note, and a resumed run does not hand its agent an event that its prompt already has.
