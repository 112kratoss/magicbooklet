# Projects: one finished work and everything that made it

Status: approved 2026-12-23. The server and the web come first (PR 1165), the app in the change after it. Agents follow.

Owner, 2026-12-23: "i will try to add a project like feature in which we can add many creations and all . i think that would be better than a single post and all", and to this plan's questions: "use the best possible way as the suggestion".

## What it is

A project is a post of several creations (`multi-creation-posts-plan-2026-12-15.md`) made for a longer work:

- an optional **final cut** on top: one uploaded picture or clip, the edit made elsewhere, up to 250 MB;
- up to **50 shots** below it: the creator's own finished creations in play order, each with an optional title of up to 80 characters, its model, settings and cost, and a Remix of its own;
- the creator's story as the post's text, and one free recipe that holds every shot's exact prompt.

It is a post in every other respect: one card in Home and on the profile, search, likes, comments, saves, shares, reports, moderation, and the three visibilities. A project can be started private, filled over days and opened when it is ready.

## Data

Nothing about where creations live changes: each shot is a `post_media` row that names its creation (`generation_id`) and holds the post's own copy of the file. The migration adds:

- `posts.is_project`, what a profile's Projects filter asks;
- `post_media.project_role` (`final_cut` or `shot`, null on every other post's rows) and `post_media.shot_title`;
- the five-item cap as "five, or a project's rows". A project's own cap (50 shots and a final cut) is held by the one function that writes its rows;
- the same room in `post_resource_purchase_media`, which copies a post's media rows at every unlock, free ones too: without it a project's recipe could not be unlocked;
- `save_post_project`, which writes a project's items, its cover, its words, who sees it and its recipe in one transaction. Kept rows keep their id, so their previews, feed copies and public copies stay. It refuses a save unless the project still stands as it was read and checked, its words and who sees it included, and a creation that was removed or deleted while its file was copied;
- `posts.first_shown_at`, set by a trigger on `posts`: a project is dated the day it is first public or shared by link, once, whether a save or a restore from the archive shows it. One made in private over a month would otherwise arrive in Home as old as its first shot;
- `post_resource_purchase_media.generation_id` and `creation_removed_at`: what a recipe's holder keeps names its creations, and an operator's removal takes the item, its prompt and its file from them too.

A project's repair work waits its turn: `claim_media_rendition_repairs` takes the shots behind a cover after every other clip, the queue-age alert leaves them out, and a new clip in front wakes the sweep behind the answer.

## Where one starts

- Studio: Select, choose in play order, then **Make a project** (Post together stays there for two to five).
- The post composer: "Made it from many creations? Make a project", which opens an empty one.
- `/post/new?project=1`, with `generationIds` for the shots to begin with. The editor of one already made is its post's own, `/post/[id]/edit`.

- The app: Profile's Creations, Select, then **Make a project**; the same line on New Post; `/post/project`, with `generationIds` or, for one already made, `postId`.

## Reads

- Every list reads a project's cover alone, with `mediaItems[0].project` (`shotCount`, `hasFinalCut`) on it. An installed app that knows nothing of projects draws an ordinary post of one item.
- The post page and the owner's editor read the shots too (`projectShots`). A shot whose creation was deleted stays, and says so.
- While a project is private, someone who took its recipe keeps the version they took: it grows there unseen.

## Writes

- `POST /api/posts` with `project`, `generationIds` (1 to 50), `shotTitles` and `finalCut`.
- `PUT /api/posts/[postId]/project`: the project whole, in one request and one transaction: what it was read as (`base`), its shots in order (kept, new, renamed, removed), its final cut, its words, its mature mark and who sees it. Two requests were half a save when the second was lost, and showed an unmarked cut until it came. A shot added to a project on show passes every check a publish asks.
- `PUT /api/posts/[postId]` still changes its words, its mark and who sees it, for a client that knows nothing of projects.
- `GET /api/posts/creation-draft?project=1`: what an editor draws of creations chosen for a project. One it cannot hold is left out and named, never a refusal of the rest.

## Not here yet

A paid recipe (posts of several have none yet either, so the two get it together), agents (`publish_post`), scenes as sections, sound files, other people's posts, and an operator's "take one shot out": until that exists, removing a creation hides the whole project, as it does a post of several.
