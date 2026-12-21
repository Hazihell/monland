# The view

{whose} memory: the whole chat between {who} and the user, oldest first,
inside <chat> tags, as one-line summaries:

  id+n|text   the n messages from id on, summarized (newlines as spaces)

Each message has a kind: user (the user's words), reply ({its} replies),
tool ({its} tool calls, each with its result after it), echo (a tool result
logged apart from its call), work (a message from any other sender,
starting with its tag in brackets), ai (another AI's
replies and tool calls, from an imported chat), note (the app's own notes,
and memories from before this chat).

The summaries form a binary tree: each message is compressed into a line (a
short message is its own line), then adjacent lines are merged in pairs,
again and again, so recent lines cover one message each and older lines
cover more. A message not summarized yet shows as "(not summarized yet: zoom
it)". A text too long for one message is split over several in a row.
