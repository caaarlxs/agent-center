# Agent Center features

What the app does, one line per feature, grouped by where it is. The app
shows this file as its guide (the "?" key): a card per section, and in it a
card per feature; the lines dated after a person's last look are "What's new".
When you add or change a feature, add or change its line here.

A section: `## {icon} Name`. A feature: `- {icon} **Title**: one sentence on
what to press or click and what happens.` Keys go in backticks (they show as
keys). A line that ends in ` · YYYY-MM-DD` is new from that day. The icons are
Lucide's names, and must be in `web/src/features/guide/icons.ts`.

## {layout-grid} Views

- {inbox} **Inbox**: one list of your sessions grouped by state; a click or `↵` opens one.
- {columns-3} **Board**: a column per state; drag a card to another column, or press `G` for a lane per repo.
- {rows-3} **Tiers**: rows by importance; `[` `]` move a session up or down a row, `<` `>` within it.
- {list-todo} **Next up**: `F` walks you through the sessions that wait for you, one after the other.
- {sparkles} **Catch me up**: `D` asks Claude to sum up what every session did since the last summary.
- {search} **Search**: `/` or `⌘K` searches every conversation, archived ones too; `⌘↵` opens it in Claude.
- {plus} **New session**: `N`, then pick a folder and write the prompt; in a git repo it can get its own worktree.
- {mouse-pointer-click} **Right-click**: anything on the page, for its actions.
- {undo-2} **Back and forward**: the mouse's side buttons, the window's arrows or `⌘[` `⌘]` walk the places you have been, as a browser does: the view, the conversation open and its tab. · 2026-11-09

## {bot} Sessions

- {sparkles} **Cards at a glance**: every card the same size; it says what the session is doing in its own words (as Claude desktop does), its question in amber when it waits for you, and three cells: files not committed, commits not pushed, PRs open. · 2026-11-04
- {bell-ring} **Waiting cards shake**: a card that waits for you shakes now and then, harder the longer it waits; one at work glows.
- {bell-ring} **Which one finished**: when a session finishes or asks you, a notice names it (Open goes there), its card flashes once, and on the canvas an arrow on the edge points at it when it is off screen; `L` opens the last one. · 2026-11-05
- {clock} **Later**: `A` or `1`–`5` puts a session away for a while.
- {palette} **Colour and pin**: `C` gives a session a colour, `P` keeps it on top.
- {command} **Quick keys**: `E` marks done, `Z` undoes, `T` renames, `O` opens in Claude, `S` stops the running turn.
- {play} **Run**: start a session's project in its folder, see where it listens and read its output.
- {square-terminal} **Terminal sessions**: a session that runs in a terminal says so; Open in Claude asks first, as Claude desktop would open a separate copy. · 2026-11-04
- {square-terminal} **Without Claude desktop**: Setup can run sessions in Claude Code's CLI instead of the app: a message wakes a sleeping session in tmux, in the background, and Open shows it in a Terminal window. Nothing comes to the front unless you open it. · 2026-11-15
- {smartphone} **Remote Control**: without Claude desktop, a button in a session's head turns on Claude Code's Remote Control, to go on with it from your phone or claude.ai/code; it gives you the link and turns it off again. · 2026-11-17
- {pencil} **Rename the session**: a name given on the board is the session's own too (as `/rename`), so the Claude app and claude.ai/code show it; when the session is busy or open elsewhere the board says so. · 2026-11-17
- {terminal} **Commands from the reply box**: `/compact`, `/clear` or any other command written on the board runs in the session (without Claude desktop the board types it in); before, it was lost without a word. · 2026-11-17
- {copy-x} **Open twice**: a session open in two places at once (a terminal and Claude desktop) is marked in red: neither sees the other's messages. · 2026-11-04

## {shapes} Canvas

- {sticky-note} **Notes**: double-click the empty canvas for a sticky note.
- {square-check} **Checklists**: in a note, `- [ ] ` makes a box to tick; a click on a line's text writes on that line. · 2026-11-04
- {link} **Notes on cards**: a note put next to a card attaches to it and moves with it.
- {frame} **Zones**: a zone groups cards; drag it and its cards and notes come along.
- {folder} **Folders**: fold a zone into a folder; a card dropped on it goes in, a click unfolds it.
- {circle-check} **Done**: drop a card on "Done" at the bottom to finish it; there it shrinks to a strip with its title, repo and age; drag it out to reopen it. · 2026-11-05
- {move} **Move around**: `Space` and drag moves the view, `+` `−` `0` zoom, a drag on the empty canvas picks several cards.

## {message-square} Conversation

- {reply} **Reply**: write in the box at the bottom; paste or drop files, or dictate with the microphone (`↵` writes what you said and sends it; a click on the recording only writes it). A draft stays three days. · 2026-11-06
- {sliders-horizontal} **Mode and model**: the pills under the box change them in the session.
- {sparkles} **New models**: the model list is the newest of each family that Claude desktop ships (Fable, Opus, Sonnet, Haiku), so a new one such as Fable 5.2 shows up once the app brings it. · 2026-11-10
- {reply} **Dictation is never lost**: leave the conversation while you dictate or while Whisper writes, and it finishes on its own and is sent to its session once written, open or not (if the send fails, it waits in that conversation's draft); if Whisper fails, your audio is kept and the toast tries again. · 2026-11-11
- {wand-sparkles} **Suggested reply**: after a turn it shows grey in the box; `Tab` or `→` writes it, "Send suggestion" sends it. · 2026-11-03
- {terminal} **Run a command**: a command block has Run, in the session's folder; one that touches prod or deletes asks for a second click. · 2026-11-03
- {messages-square} **Selected text**: select text in a conversation for Side chat (a new session that knows the whole conversation, to ask about it) or Reply (it goes quoted into the box). · 2026-11-04
- {git-fork} **Fork**: the link under one of your messages starts a new session from that point.
- {map} **Map**: in a long conversation, the rail on the right marks your messages, questions and failures; a click goes there.
- {list-tree} **Fold steps**: when a turn ends, what Claude said and ran on the way folds into one line ("11 steps, 14 actions") and the answer stays; a click unfolds them. While it works, every step shows. Settings › Look turns it off. · 2026-11-09
- {circle-arrow-right} **Next steps**: when a session waits, chips offer the obvious step: review, commit, push, open the PR.
- {download} **Files beside the chat**: a file chip or a link to a file opens it beside the conversation, over the board, so you read and write at once; drag its left edge to widen it, `Esc` closes it, Files opens it in its tab, and the chip's arrow downloads it. · 2026-11-05
- {code} **Paths open in Code**: a file or folder of the session's repository named in the conversation (`backend/app.py`, `src/api.ts:42`, a folder) is a link: the file opens in the Code tab at its line, a folder unfolds in its tree; back in the conversation, you are where you left it. · 2026-11-17
- {eye} **Pictures in Code**: a picture in the Code tab's tree (PNG, JPEG, GIF, WebP, SVG…) opens large over the page; the editor shows only text. · 2026-11-17
- {list-checks} **Your own tiers**: Edit tiers, on the Tiers view, makes the rows yours: name them, pick their colour, move them up or down, add up to 20 or remove one (its cards go to the last row); Reset brings the default ones back. Cards keep their row when you rename or move it. · 2026-11-17
- {file-text} **Documents**: a Markdown file shows as a page, line for line: sections under a rule, lead-ins and list numbers in colour, quotes as callouts, striped tables; a click on one of its `[ ]` boxes ticks it in the file; a double-click on a paragraph (or its pencil) lets you write it, a `____` blank picked ready to type over (`⌘↵` or a click away saves, `Esc` leaves it), and Source edits it all (Save or `⌘S`). · 2026-11-05
- {refresh-cw} **Compacting and retries**: while a session compacts its conversation, or tries a failed call to the API again, its orb and its line say so (with the attempt): it is not stuck. · 2026-11-04
- {gauge} **Context**: the ring under the box shows how full the context is; hover it for the tokens and the cost.

## {panel-right} Session tabs

- {file-diff} **Changes**: the branch's diff; click a line to comment, and the comments go to Claude as one message.
- {git-commit-horizontal} **Commits**: the history of every repo the session touched, as a graph.
- {code} **Code**: the repository in an editor; `⌘P` opens a file, `⌘⇧F` searches, `⌘S` saves.
- {git-pull-request} **PRs**: the session's pull requests, their checks and reviews, merge and close, and the files changed.
- {ticket} **Tickets**: the Jira tickets linked to the session, as a tree from the epic down to its sub-tasks, each with its kind in words; a click shows one below. · 2026-11-04
- {activity} **Trace**: a turn on a timeline, with its model calls, tools, subagents and slowest step.
- {file-text} **Files**: what the session sent or wrote, shown here (Markdown, PDF, Word, Excel…); Download saves it. · 2026-11-03
- {list-checks} **Tasks**: the organizer tasks made in this conversation, to tick off.

## {ticket} Jira

- {kanban} **Tickets view**: your Jira tickets on your team's board columns, with filters; By parent groups each under the highest ticket above it (its epic, else its story), and a row's chevron folds it. · 2026-11-09
- {file-text} **A ticket, whole**: description, comments, parent and children, and the sessions linked to it.
- {ticket-check} **Status and comments**: on a ticket assigned to you, change its status and comment.
- {plus} **Sessions from tickets**: tick one or more tickets to start a session about them, or link one to a session that exists.
- {lightbulb} **Sync hints**: a hint shows when a ticket's PR is ahead of its status in Jira.

## {workflow} Pipeline

- {workflow} **Pipeline**: agents take a Jira ticket through Refine, Plan, Build, Review, Staging, Test, Prod and Smoke, and stop wherever a person must decide. · 2026-11-03
- {play} **Run pipeline**: in a ticket, Run pipeline starts the refinement; on someone else's ticket, Assign to me and run takes it first, with a second click to confirm.
- {kanban} **The board**: Pipeline in the sidebar shows a column per stage and a card per ticket, all the same size: its orb, the one line that matters now, its key, cost and time; a click opens the ticket. · 2026-11-04
- {bell-ring} **In the sidebar**: beside Pipeline, how many agents are at work (green) and how many finished since you last opened them ("new"); opening one there reads it. · 2026-11-09
- {orbit} **Stage effects**: a card's right part shows its stage at work (Refine's steps falling, the plan's graph, code raining in Build, Review's scan, packets to staging, Test's grid, rings in Prod, Smoke's heartbeat); it stops in amber when it waits for you, red when it failed, grey when done. · 2026-11-04
- {fast-forward} **Run to review**: next to Run pipeline, Run to review refines, plans, builds and reviews on its own, stage after stage, and stops before staging with the PRs done; a stage that asks waits for your answers, then goes on. Stop auto stops it after the stage at work. · 2026-11-04
- {message-circle-question} **Refine**: the agent reads the ticket and the code and asks only what it cannot decide, each question with its proposal; change what you want and Send to Jira and continue (`⌘↵`).
- {list-tree} **Plan**: it splits the work into units, one per repo, with a to-do list, the scripts to run on the data and the order of the release.
- {hammer} **Build**: it writes the code and opens a draft PR per unit; the to-do list ticks itself as it goes.
- {eye} **Review**: it reads the PRs and lists findings, blocking or minor; tick the ones to fix and Fix with build sends them back. A blocking one stops the release.
- {shield-check} **Checks**: after every stage the board checks by itself that the repos are clean, the PRs are drafts on the plan's branch, CI passes and no test was deleted, switched off or lost assertions; a check that fails warns, it never stops the agent.
- {server} **Staging**: the board merges and deploys each repo in the plan's order; a script on the data first runs as a simulation, with a CSV report to read before Run for real.
- {git-fork} **Conflicts**: a PR that no longer merges into its base goes to an agent before the merge: it merges the base into the PR's branch, keeps what each side does, runs the tests and pushes. Where it cannot (a conflict only a person decides, tests that fail) the step stops and says why; Retry hands it over again. · 2026-11-06
- {scale} **Gate agent**: an agent looks at each step that waits for you (a simulation's report, a tag, a release PR) and says go or hold, and why; the yes is still yours.
- {flask-conical} **Test in staging**: an agent checks each acceptance criterion in staging and marks it pass or fail, with its evidence; a failure stops the way to prod.
- {flask-conical} **Untested criteria**: a criterion the test could not try (no data for it, no device) is not a failure: it shows in amber with why, opens no [Fix] and keeps prod shut until you press Checked by hand. A failure that already has its [Fix] open never gets a second one. · 2026-11-09
- {hammer} **Fix what failed in staging**: when the test finds failures, Fix with build sends the ticket back to Build: the agent opens new PRs that fix those criteria (with a test that reproduces each one first), then review, staging and the whole test again; the [Fix] sub-tasks follow it in Jira, and staging only takes the new PRs. · 2026-11-09
- {rocket} **Prod**: every step asks first, and the riskiest (merge, tag, run for real) ask twice; where the team set one, a dialog first reminds you what must be done outside the board, like a mobile build sent to the store.
- {heart-pulse} **Check prod**: after the release, an agent checks in prod that what the ticket asked for works.
- {undo-2} **Roll back**: Roll back staging or Roll back prod undoes the release the other way round (a revert PR for each merge, the previous tag deployed again); it asks twice.
- {ticket-check} **Jira status**: the board moves the ticket as the team does: sub-tasks to In progress when the build starts and to In review with their PR, to Done in staging; the story to Ready for prod when the test passes, or reopened with a [Fix] sub-task per failure, and to Done in prod. Only what is yours moves; the rest is a warning in Checks. · 2026-11-04
- {book-text} **Reads it all**: a stage reads the whole ticket (its children and their sub-tasks), the Confluence pages it links to as they are now (a struck line is a decision dropped), the team's system map and, read-only, the Figma designs it links to; what it proposes is marked "Propuesta, confirmar", and what the docs miss comes back under "Para actualizar la documentación". · 2026-11-04
- {list-tree} **One ticket, all it holds**: the ticket you run takes in everything under it assigned to you, at any depth (an epic's stories and their sub-tasks): one card, one refine, one plan, one build, one review, one release. Jira moves each story of yours by its own criteria; nothing is written on a ticket that is not yours. · 2026-11-09
- {user-check} **Run mine**: on a ticket of someone else's with work of yours under it (an epic of the team), Run mine runs what is yours, as one card; the ticket itself is context and nothing is written on it. · 2026-11-09
- {log-out} **Remove from pipeline**: takes a ticket out (an epic, with its tickets): the agent stops, the labels go, the run is put aside; Jira's statuses, the PRs and the code stay. · 2026-11-09
- {trash-2} **Clean up**: on a ticket with runs put aside (by Remove or Start over), the bin lists what they left: worktrees, local branches, the runs' folders; you pick and Delete. A branch with commits not on GitHub says so and is not picked at first. · 2026-11-09
- {ticket} **Proposed tickets**: a stage proposes a ticket apart (a bug out of scope, a split, or one you asked for in an answer), written as the team's template with its priority; one that depends on an answer waits inside its question. Edit it (title, type, priority, description), then Create it (yours, linked to a ticket of yours, or a sub-task inside it, with its format in Jira) or Dismiss it. The agent never creates one. · 2026-11-10
- {flask-conical} **Evidence**: each criterion of a test shows its proof under it (screenshots on desktop and phone, the PDF staging made, the request and its response, rows before and after); a click opens it, and it goes to the Jira story for QA. · 2026-11-04
- {list-checks} **Code debt**: Build and Review note the code that breaks a team rule but that their ticket does not touch, instead of fixing it there; Debt, on the Pipeline view, lists it by repo, once per file and rule, and turns the points you pick into one Jira ticket (or dismisses them). Improvements sit apart: what a shared library (core-lib, shared components) could offer and a ticket wrote by hand instead of changing the library. A grave point is also a warning in its ticket. · 2026-11-05
- {bot} **Specialists**: under the pipeline's columns, the same columns again, each one its stage's agent on its own: Refiner, Planner, Builder, Reviewer, Tester and Prod checker. The + in a column hands it a ticket with its children; it writes only its files (the Builder, its PRs as drafts), and a click on its card shows what it left. Drag the line between the halves to share the board. · 2026-11-05
- {plus} **What you hand it**: paste a ticket, its link or PR links, as many times as you like; each turns into a row with its title, and the Reviewer adds what you left out (the ticket the PRs name, or the open PRs that name the ticket or its children). Untick what it should not take; `↵` sends it. · 2026-11-05
- {git-pull-request} **Publish to the PRs**: in a review job, tick the findings and Publish to the PRs posts them as a review on each PR, each on its line where it has one; it asks twice. · 2026-11-05
- {circle-arrow-right} **Continue in the pipeline**: a refinement, plan or build job of your ticket goes on in the pipeline where it ended, at the next stage's door, without doing it again; it asks twice. · 2026-11-05
- {message-circle-question} **Ask the agent**: under each question it asks, each test result that is not a pass and each review finding, Ask opens a short chat with the agent that wrote it, in its own session (it knows the ticket, the code and what it did) and only reading; the answers stay on the ticket. Questions and results also come with a plain-words why. · 2026-11-09
- {rows-3} **Passes**: a stage run more than once (a fix, a test again) shows a row of its passes above its panel; the latest at first, and a click shows an earlier one as it left it (its units, findings or results, and its document). · 2026-11-09
- {circle-arrow-right} **Stop and Build again**: Stop ends an agent at work (it asks twice); after a rollback, Build again builds the ticket anew, since that environment runs the code from before it. · 2026-11-09
- {flask-conical} **Test after a fix**: a test that follows a fix tests in depth what was fixed, what failed or was not tried before and what the fix's repos touch, and the rest with a quick look; it still reports every criterion, so prod decides on all of them. · 2026-11-09
- {lock} **Limits**: agents never merge, push to main or touch prod: only the board does, step by step. Start over clears the runs and the labels; the comments stay in Jira.

## {panel-left} Sidebar

- {gauge} **Where it goes**: under Limits, what your tokens went on in the last hour, 5 hours, day, week or month, at API prices: by kind (re-reading the conversation, saving it to the cache, Claude writing), where the sessions ran, projects, models and each conversation with what one more step of it costs. A conversation that re-reads over 400K tokens a step shows it over its reply box, with Compact (`/compact`, while its cache is alive); one idle for over an hour, from 200K, shows what its next message costs to write the cache again, with Start fresh: Sonnet writes a handoff note from it (without waking it) and a new session starts in its folder, with its model and mode, from that note, and opens, and the old one's tasks go with it; under each of your messages, what that turn cost. · 2026-11-11
- {timer} **Limits**: your 5-hour and weekly use, when each resets, and where your pace gets you; the chevron by "5 hours" folds it into one line (5h on the left, the week on the right), and it stays as you leave it. · 2026-11-06
- {book-text} **General context**: read and edit CLAUDE.md and what each project remembers.
- {wrench} **Customize Agent Center**: opens the session you change Agent Center from; right-click a card for "Use to customize Agent Center" (one at a time); that session leaves the views until you pick another (a right-click on Customize stops it); the button lights up blue with an answer you have not read, amber when it asks you. With none picked, it offers your latest sessions or a new one. · 2026-11-06
- {paw-print} **Pets**: open packs and send a pet out on the board to keep you company. · 2026-11-03
- {sparkles} **Pets grow**: a pet out on the board earns XP with your work (a turn its session finishes, one more for the pet that kept it company, a PR opened or merged). It levels up fast at first and grows through six stages, more powered up at each (bigger and glowing, then an aura of energy, a golden one with a crown, and at 50 an electric one with lightning); every 20th level brings a pack. · 2026-11-10
- {sparkles} **Luck in packs**: the higher the level of a pet on the board (the higher of the two), the likelier rare, epic and legendary pets come out: twice as likely at level 20, four times at 60. The packs screen shows your chance of rare or better in each card. · 2026-11-10
- {paw-print} **Two pets and what they do**: a second pet goes out as the buddy (the paw on it in the collection). Their energy is what is left of your 5-hour limit: full, they run; nearly spent, they drag their feet; out of tokens, they sleep until it resets. They sleep at night and stay home at the weekend. A session that works has a pet at its laptop on its card; one that asks you has a pet in front of it, looking. With nothing going on, the two play: tag, a nap side by side, one on the other's head; a merged PR is a high five. Their menu: pet it, play ball, your pets. · 2026-11-10
- {sparkles} **Pets by what they are**: ten categories (cats, dogs, other animals, anime, games, cartoons, AI and tech, fantasy, people, objects), read by Haiku from each pet's name and description. Each category has its share of every rarity, ranked by how famous the character is and then how loved; only a famous character is legendary, and only its best version. · 2026-11-23
- {bell-ring} **Session notes out of the way**: the note with Open when a session finishes or asks you sits at the bottom left, past the sidebar, clear of the conversation; one that only finished does not show while you write, and Setup turns them all off. · 2026-11-23
- {bell-ring} **Meeting reminders**: 10 minutes and 1 minute before a meeting in your Google Calendar, a note on the board with Join (its Meet) or Open, or a notification of the Mac when you are in another window; not for all-day events or the ones you declined, and each told once. Setup turns them off. · 2026-12-01
- {users} **Invite people as Google Calendar does**: a new event is made in a panel beside the week, and sits on the week as you set it: drag it to another time or day, stretch it from its bottom edge, or click an empty hour to move it there. Its guests are found as you type, by name or email, in your company's directory (names and photos), the people you write to and the people you meet (who you meet most first). Each guest's busy times are drawn on the week, a colour each, so the free time shows at a glance; the event turns red where it clashes, and Find a time moves it to the next moment everyone is free. · 2026-12-01
- {calendar-days} **Calendar by month**: Week or Month at the top (the day view is gone). The month shows each day with its events, all-day ones first, then by time; a day's number, or +N more, opens its week, and a click on a day makes an event there, at 9:00. · 2026-12-01
- {message-circle-question} **Questions on the screen**: a choice Claude Code asks only in its terminal (a model switch after its safeguards flag a message, say) shows in the conversation with a button per option, in a session the board runs in tmux. · 2026-12-26
- {zap} **Tabs at once**: back on a session tab (Changes, Commits, PRs, Files, Tasks, Trace), what it showed is there at once and updates behind; PRs and Commits are asked when a session opens, and each tab when the pointer is over it. · 2026-12-24
- {bell-ring} **No notes on screen**: the notes at the bottom of the board (what just happened, errors, a session that finished, a meeting about to start) are off; Setup › Alerts › Notes on screen turns them on again. · 2026-12-18
- {sparkles} **SQL: tabs, saved queries and Ask Claude**: each connection keeps its queries in tabs; ⌘S saves one with a name, in the list at the left. ⌘I asks Claude for a query in your words: it knows the tables and what each column holds (the database's comments, which dbt writes), and reads the project folder you give the connection (a dbt repo) to know where each fact lives. On a connection that can write, a query that changes data (insert, update, delete, drop…) asks you first, and warns when an UPDATE or DELETE has no WHERE. · 2026-12-01
- {database} **SQL**: a Postgres database in its own section (0): directly, or through an SSH host as `ssh -L` does, its password in the keychain. Its schemas and tables on the left (a click writes the name, ▶ shows the first 100 rows), the query with completion of tables and columns, ⌘↵ runs the selection or all; the results in a grid you copy or save as CSV, the first 1,000 rows, its history, and Cancel. Read-only unless you allow it to write. · 2026-12-01
- {panel-left} **A rail and a top bar per section**: the sections are icons on a narrow rail at the left (or, opened with its last button, icons with their names; the choice is kept) (Sessions, Tickets, Pipeline, Mail, Calendar, SSH), each with what waits there; at its foot, the 5-hour limit as a ring (a click: the limits, the sessions' memory and the sent files), customizing, the general context, the alerts, Settings and the guide. The top bar shows what the open section has: for your sessions, Inbox, Board, Canvas and Tiers, the repo they show (a menu) and the view's tools; always the search, Catch me up, Next up and New. · 2026-12-01
- {globe} **Local pages beside the conversation**: a link to localhost (a dev server a session runs) opens beside the conversation, with its address, reload, a phone's width and a way out to a window; the globe in the panel opens the session's last one. Only pages this Mac serves. · 2026-11-24
- {smartphone} **The iOS simulator beside the conversation**: the simulator running on this Mac (the one Claude desktop or Xcode started) shows beside a session; a click taps it, a held click is a long press, a drag swipes, and what you type goes to its focused field, so the agent sees what you do. It costs only while open. Setup checks Xcode, its license and an iOS runtime, and installs AXe with Homebrew. · 2026-11-24
- {move} **Pet size**: − and + by each pet out, in Your pets, make it smaller or bigger (60% to 200%), on top of the size its level gives it. · 2026-11-10
- {paw-print} **Ball for two**: thrown, the two pets race for the ball and the winner brings it back; let go slowly on one of them, and the two throw it to each other until the game ends. · 2026-11-25
- {paw-print} **Throw your pet**: drag it and let go with speed and it flies like the ball, tumbling, bouncing off the floor and the edges of the window, then gets up; let go slowly and it stays where you put it; a click on it in the air catches it. · 2026-11-10
- {bell-ring} **Notes**: what just happened shows at the bottom in the middle, as a card: an icon of its kind in its colour (done, error, warning, information), a title and its detail, its action as a pill, and a bar that runs out with it (hover to keep it). · 2026-11-11
- {settings} **Settings**: setup steps for this Mac, alerts (notifications, chime, reading aloud) and the look; it warns when the terminal and Claude desktop use different accounts. · 2026-11-04
