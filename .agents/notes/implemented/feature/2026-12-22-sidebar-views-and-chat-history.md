## Problem

The workbench sidebar exposed a template tree full of empty categories and did not offer a real way to revisit earlier project conversations. The project already stored multiple chat sessions and file history, but the chat API read only the active session.

## Decision

The sidebar has three persisted views named Directory, Resources and Conversations. Directory opens the canonical manuscript folder. Resources shows custom folders and canonical resource folders that contain files or folders. Empty canonical resource roots stay hidden from the view while remaining in storage and available to the Agent.

Conversations lists session summaries owned by the authenticated user for the current project, newest first, with bounded offset pagination. A separate read endpoint selects one session by its project and user ownership and reuses the existing hot and archived message cursor logic. Opening a session performs reads only. Sending a later message passes that selected session ID, which the existing Agent session resolver validates and activates before appending the message.

## Alternatives considered

- Reusing the project active-session endpoint for each history row would display duplicate active content and make archived conversations impossible to open. A session-specific read endpoint preserves ownership and archival behavior.
- Deleting or omitting empty canonical roots would simplify the tree but break stable file type routing and existing projects. Filtering the resource view keeps storage and Agent behavior intact.
- A fixed mock history list would make the sidebar look populated without preserving real messages. The sidebar reads real session rows and displays an actual empty state when none exist.

## Consequences

Directory and resource navigation remain local to the user's browser. Conversation history follows server state and loads in pages of 50. Sending from a selected inactive conversation makes that exact owned conversation active, while merely opening it does not alter the database. Tests need to cover ownership, pagination, historical reads and selected-session writes.
