# Moderation Operations

This workflow is restricted to trusted staff using the Supabase service role. Never paste the service-role key into a command, ticket, report note, or chat. Keep it in the protected runtime environment (the local script loads `.env.local` when present).

## Before first use

1. Apply all pending Supabase migrations, including `20260728143000_post_comments_integrity.sql`.
2. Give each moderator a real Magicbooklet auth account. Its `auth.users.id` is the required reviewer id and becomes part of the audit record.
3. Fill and approve the operating roster below. Placeholder values mean the launch gate is still open.
4. Set `CHILD_SAFETY_CONTACT_EMAIL` to the staffed safety inbox. `/child-safety` falls back to general support so the page always works, but that fallback is not proof of staffed safety coverage.
5. Configure and successfully run `.github/workflows/backend-alert-watchdog.yml` with the production `OPS_READ_SECRET`.

## Required operating roster

Do not put credentials, private phone numbers, or personal data in this repository. Replace each placeholder with a role or on-call alias in the restricted operations system and link that system from the release record.

| Responsibility | Assignment before launch |
| --- | --- |
| Safety accountable owner | `<assign safety owner>` |
| Primary queue moderator | `<assign primary moderator>` |
| Backup / absence cover | `<assign backup moderator>` |
| Child-safety escalation contact | `<assign monitored inbox and on-call alias>` |
| Legal / required-reporting escalation | `<assign approved escalation path>` |

## Queue service levels

- Review the queue often enough that no report reaches four hours without staff attention. The backend alert payload emits `MODERATION_QUEUE_AGE_WARNING` at four hours and `MODERATION_QUEUE_AGE_SLO_BREACH` at 24 hours.
- Keep fewer than 10 open reports during normal operation. The payload warns at 10 and degrades at 25.
- A credible child-safety or imminent-harm concern must be acknowledged within one hour and access restricted immediately once the content is located. Complete legally required escalation without waiting for the general 24-hour review SLO.
- Every other report must receive an initial decision or documented investigation state within 24 hours.
- Record the coverage schedule and hand-off procedure in the restricted operations system. A CLI, endpoint, or mailbox does not constitute staffing.

The protected `/api/ops/backend-alerts` response includes `signals.moderationOpenCount`, `signals.moderationOldestAgeMinutes`, and source-labelled moderation alerts. The external watchdog treats a degraded queue as a failed run.

## Queue review

```sh
npm run ops:moderation -- list
npm run ops:moderation -- list --limit 100 --json
```

The JSON form includes user-supplied report details and must be handled as sensitive operational data. Review the queue on a staffed schedule and after any safety alert; an unattended CLI is not a substitute for staffing or alert delivery.

## Reported posts

After reviewing the post, report details, and any linked unlock, take down a violating post with an explicit rationale:

```sh
npm run ops:moderation -- take-down-post \
  --report-id <report-uuid> \
  --reviewer-id <moderator-auth-user-uuid> \
  --note "Policy section and concise evidence summary" \
  --confirm
```

The transactional action hides the post, makes a linked generation private, drafts a published resource bundle, unlists an active marketplace asset, and resolves duplicate open reports for that post. After the database commit, the command deletes every post-scoped object and preview from the public `showcase_media` bucket and verifies that none still exists. If deletion or verification fails, the command exits unsuccessfully; rerun the same command to retry the idempotent cleanup.

The CLI runs outside the app, so it cannot clear the app's cached feed pages itself, and the signed-out home page inlines its first card's poster, so deleting the files does not hide the post there. After the decision the command asks the app to refresh them (`GET /api/cron/showcase-feed-invalidate` at `NEXT_PUBLIC_SITE_URL`, with `CRON_SECRET` as its bearer, both read from the environment), and the post leaves the home page at its next visit. A dismissal refreshes them too, since closing a post's last open report returns a flagged post to the feed. So does a command that fails, before its error and exit code: the take-down commits before its media cleanup, and a cleanup failure, or the "outside the reported post scope" refusal, leaves the post already hidden. When either variable is missing or the request fails, the decision still stands and the command prints a warning with the exact `curl` to run from the `ugc-app` folder, which reads `CRON_SECRET` from the shell or `.env.local` as the command did, without printing it; until it is run, the home page can show the post for up to 15 minutes. When `NEXT_PUBLIC_SITE_URL` is not an https address or is this machine, the command also warns that the public site was not asked, and prints the command for it. A rerun of the take-down asks again.

A creation's post serves a copy filed under the creation (`showcase/<generation>/`, or `private-posts/<generation>/` when marked NSFW); the take-down deletes that copy and leaves the creator's private original. When the creation was deleted after it was posted, the post keeps serving its copy and records the creation in `posts.deleted_generation_id` (the database writes it when the delete unlinks the post), and the take-down deletes the copy from that folder; the original is left only in the folder of the post's owner or of a guest linked to them. A post with media in any other creation's folder, or with an original in someone else's folder, makes the command refuse with "outside the reported post scope" before deleting anything; find the row that names the other folder, or whose folder holds the original, before rerunning it. A post unlinked before that record existed (2026-10-30) whose folder the migration could not prove refuses the same way on every rerun: check that no other post or post media row names a file in its folder, then remove the copy by hand.

Public Showcase objects use a one-day browser and image-cache TTL (`SHOWCASE_PUBLIC_MEDIA_CACHE_TTL_SECONDS` in `src/lib/showcase-media-cache.ts`, also the web image optimizer's `minimumCacheTTL`). Storage deletion removes the origin object and purges the CDN copy, but a viewer who already loaded the media can keep replaying it from their own browser cache for up to a day after a take-down. A returned `externalMediaRevocationRequired: true` means the post also references a provider-hosted URL that this command cannot delete; complete that provider action and record it in the incident system before closing the case.

An uploaded post keeps its media in the private `post_media` bucket (`private-posts/<post>/`), and `/api/media` checks the post again at every request. While the post is public, a link that route hands out lasts up to 15 minutes, and the viewer's browser may keep the redirect for up to 13. Hiding the post (`hide`, or `/admin` → Posts), or its owner archiving it, making it private, marking it NSFW or deleting the account, stops every new view at once but does not revoke a link already handed out: it keeps working for up to 15 minutes. When the media must stop at once, use `take_down`: it deletes the objects, which ends every link.

Since 2026-11-23 a public uploaded post is also served from public copies of those objects (`showcase_media`, `public-posts/<post>/`, `src/lib/post-media-public-copies.ts`), recorded on its `post_media` rows (`public_copy_paths`). Every write that ends the post's public reading (a hide or take-down, an archive, made private, marked NSFW, a tombstone, a delete, its owner deleting the account) clears those records in its own transaction, so the app stops naming the copies at once, and queues them in `post_media_public_copy_queue`. `hide` and `take_down` then delete the copies before they answer (`take_down` verifies each one gone with the private objects; a `hide` whose removal Storage refused says so, and the `showcase-media-revocations` job retries it within the hour). A viewer who already loaded a copy can replay it from their own browser cache, as with any public post. A `restore` makes the copies again.

Dismiss a report only after confirming the content does not violate policy:

```sh
npm run ops:moderation -- dismiss-post \
  --report-id <report-uuid> \
  --reviewer-id <moderator-auth-user-uuid> \
  --note "Concise dismissal rationale" \
  --confirm
```

## Copyright and trademark complaints

The Terms (section 8, 2026-10-30) keep AI fan art of well-known characters up: it stays personal and unsold and comes down when the rights owner asks. A resemblance alone is not a reason to remove a post; a complaint from the owner, or from someone acting for them, is. Complaints arrive two ways: a "Stolen content" report on the post (web post page, or the app viewer's ••• menu; it needs an account) or an email to the support address with the details section 8 lists.

1. Check the complaint names a work, the posts, and who is asking (the owner or their agent), with the good-faith statement. Ask by email for what is missing; a "Stolen content" report from someone not shown to be the owner is not enough on its own.
2. While you decide, hide the post from `/admin` → Posts (reversible, and it records who and why). Do not take it down yet: a take-down cannot be restored.
3. Email the poster (the account's address) with the complaint and how to reply. Section 8 promises no automatic notice, so this email is the notice.
4. If it infringes, take it down: from the report (`take-down-post` above) or, for an emailed complaint, from `/admin` → Posts. If it does not, restore it from `/admin` → Posts and dismiss the report. A poster whose post was taken down by mistake posts it again, as section 8 says.
5. A paid recipe or bundle featuring someone else's characters or brands breaks section 8 whoever complains: take it down, and before paying out, check the seller's requests for earnings from it (section 8 lets us withhold them).
6. Keep a note of each confirmed infringement per account; suspend an account that keeps infringing (`/admin` → Users).

Emailed complaints do not enter the queue or its 24-hour alerts: answer them from the support inbox within the same service level.

## Comment reports

The queue includes the comment id, post id, current status, and a short body
preview. The preview is of the comment as it reads now. Its author can edit a
comment (since 20261113191038), so a comment reported for words it no longer
holds is checked against what each edit replaced, kept append-only in
`public.post_comment_edits` and read with the service role:

```sql
select previous_body, replaced_at
from public.post_comment_edits
where comment_id = '<comment-uuid>'
order by replaced_at;
```

The queue says when there is anything to look for: `list` prints
`comment_edited` beside the body ("edited, 2 earlier versions"), from
`post_comments.edited_at` and the count of kept versions, and leaves it empty
for a comment that was never reworded. After
confirming a violation, in the current words or in replaced ones, resolve the
report:

```sh
npm run ops:moderation -- resolve-subject \
  --report-id <report-uuid> \
  --reviewer-id <moderator-auth-user-uuid> \
  --note "Policy section and concise evidence summary" \
  --confirm
```

`--note` is required. Subject decisions now persist a rationale to
`moderation_reports.resolution_note`, matching post takedowns; the resolver
rejects a decision that would leave the audit record unexplained.

For a comment target, this command atomically soft-removes an active comment as
`removed_by_moderation`, repairs the post and parent-reply counters, records the
reviewer and review time, and resolves every open duplicate report for that
comment. It is idempotent when the comment or report was already resolved.

Dismiss a non-violating comment report with `dismiss-subject`; dismissal leaves
the comment untouched and closes only the selected report.

## Template reports

A viewer can report a published template from its page on the web and in the
app (`targetType: 'template'`; reasons `spam`, `stolen_content`,
`unsafe_content`, `other`). The queue shows the template's name, description,
status and creator; review the demo at `/templates/<slug>`.

After confirming a violation, resolve the report with `resolve-subject` (the
console's button reads "Take down template"). For a template target the
resolver, in one transaction, disables the template (`status='disabled'`,
`is_active=false`, as the creator's own Disable does) so it leaves the catalog,
its page answers not found and no new run starts; records the reviewer, the
review time and the note; and resolves every open duplicate report for that
template. It is idempotent when the template or report was already resolved.
Runs already started finish from their snapshot. The catalog's cached page can
show the card for up to five minutes, as after the creator's own Disable. The
take-down also sets `templates.moderation_disabled_at`, a hold: the creator's
publish and test runs answer 409 `TEMPLATE_TAKEN_DOWN`, and their page reads
"Taken down". No product path lifts it; a deliberate reversal clears that column
by SQL (`update public.templates set moderation_disabled_at = null where id = …`),
after which the creator can publish again.

Dismiss a non-violating template report with `dismiss-subject`; dismissal leaves
the template live and closes only the selected report.

## User and generation reports

For a user or generation report, first complete the required manual safety action. Then record the outcome:

```sh
npm run ops:moderation -- resolve-subject --report-id <report-uuid> --reviewer-id <moderator-auth-user-uuid> --note "<rationale>" --confirm
npm run ops:moderation -- dismiss-subject --report-id <report-uuid> --reviewer-id <moderator-auth-user-uuid> --note "<rationale>" --confirm
```

The same subject-report command records final status, reviewer, review time,
and the rationale supplied via `--note`. For user and generation targets,
complete the required manual safety action before resolving. Keep any material
beyond a concise rationale — full investigation detail, personal data, external
report identifiers — in the restricted incident system rather than in the note.

## Removing a creation, and the posts that hold it

A creation can be in more than one post: its own, and since 2026-12-22 any number of posts of several creations (2 to 5 of a creator's own creations in one post). A post of several keeps its own copy of each creation's file, and its free recipe holds each creation's exact prompt. No read of a post asks how its creations stand, so a creation's removal has to act on the posts themselves.

- **Removing a creation in the admin console hides every post that holds it**: the creation's own post and each post of several, whatever its state (public, shared by link, private, archived, flagged by an open report). Each is hidden by the post's own hide action, one audit row a post, with the removal's rationale after "Shows a creation removed by moderation." A private or archived post is hidden too, so that it cannot be shown later. A post already down is left as it is. The console says how many posts were hidden and links to Posts, filter Hidden. Hiding a post takes its recipe and marketplace listing off sale and holds back its buyers' access until the post is restored, as any post hide does. **To keep a post down after its creation is restored, restore the creation first and hide the post afterwards.** The console offers no Hide on a post that already reads hidden, only Restore and Take down, and a take-down deletes its media for good. A second hide can still be recorded: from a page loaded before the first one, by the automatic content check, or by two actions in the same seconds. It finds nothing on sale and records nothing, and the post's restore puts back what every hide since the post's last restore took off sale (migration `20270101232642`; before it a restore reversed only the latest hide, and after two hides the recipe stayed a draft and the listing unlisted). **A restore brings the post back whatever its creator changed meanwhile, and puts on sale only what the post may offer as it then stands**: nothing from a post that went private or into the archive while it was hidden, or whose account is being deleted, no recipe its creator removed, and no listing from a post shared by link. A recipe held back because the post was private or archived goes on offer again when its creator puts the post back on show (a public post's only if it passes the listing check, and not if the post was hidden again first); its listing does too only where the recipe has been sold. The console does not say that something was held back: open the post to see. A recipe that was already off sale when the post was hidden, by its creator's choice or because the post was archived or private at the time, is not brought back: the creator publishes it from the post's Edit, as they do for a post that was hidden twice and restored before that migration.
- **A removed creation cannot be deleted by its creator while a post still holds it.** A post keeps its own copy of the file, and what keeps such a post down is its link to the removed creation, which a delete would cut. The creator is told to delete the post first; a removed creation that no post holds is theirs to delete. A post that people have unlocked is never deleted, though: the creator's delete leaves it as a tombstone (private, archived, still naming its creations), kept for those people. A removed creation in such a post stays for as long as the account does, and its creator is told so ("…cannot be deleted: the post it is in is kept for the people who unlocked it.", `CREATION_REMOVED_POST_KEPT`) instead of being sent to delete the post again. Restoring the creation makes it deletable again.
- **If some posts could not be hidden**, the console says "The creation is removed, but N posts that hold it could not be hidden. Press the button again to finish." (or that its posts could not be gone over). Press it again: the removal is not repeated and the posts that are left are hidden. After a reload the row reads as removed and offers **Hide its posts**, which goes over them again and never records a removal. Use that button too for a creation that was removed before 2026-12-23, when a removal hid no post, and after removing a creation of an account that is posting at that moment: a post of several being made in the same seconds as the removal can miss it. Two cases the button cannot find, because nothing is left that names the creation: a post made in those seconds whose creator also deleted the removed creation before the button was pressed, and the own post of a creation that was removed and then deleted by its creator before 2026-12-23 (such a post reads `deleted_generation_id`, and the removal's own record went with the creation). Look at the account's posts. A post whose hide stands may still have public copies of its media queued for removal; the revocation job removes them within the hour.
- **A removal is answered by what the creation reads afterwards.** A row that still offers Remove for a creation that is already removed answers "already removed… its row offers Hide its posts" and hides nothing: reload. A removal sent again after the creation was restored from another tab answers that it was restored again, and removes nothing: send a new removal.
- **Restoring the creation brings back the posts that are down for its removal and nothing else**, each by its own restore with its own audit row. The creation's own post comes back first ("Brought back ahead of its creation's restore."), because the database does not make a creation public again while its own post is hidden; the rest follow ("Hidden for a creation whose removal was undone."). The console says how many came back and how many posts that hold the creation are still hidden. A post stays hidden when it holds another creation still removed (restore that creation too), when you have hidden or taken it down by hand since, and when a report on it was upheld.
- **A restore that does not go through leaves no post up.** Whenever a restore ends with the creation still removed (a refusal, an error, a submission the database had already recorded as something else, or its first step failing after it brought the own post back), every post that holds it is hidden again, the own post that came back first included. If one could not be hidden the console says so, as after a removal: press the button again. Its own post is public for the moment between the two steps. Where the restore's own answer was lost on the way and its posts could not be read either, the console does not guess: "The restore's answer was lost… it may or may not be restored. Reload the page, then press the button again if it still reads removed."
- **A creation that was public, and whose own post is down by a separate decision, is not restored.** The console answers "This creation's own post is down by a separate moderation decision…". If you hid that post by hand, restore the post first (the console notes that its creation is still removed) and then the creation; the post's restore puts its recipe back on sale also when the removal had hidden it before you did (see the first point). If the post was taken down, on a report or from the console, it cannot come back, and neither can the creation: the database's restore would have to leave it not public, which it does not do today. Where the post is down for the removal alone and could not be brought back just then, the console says to send the restore again.
- **A hidden post is not restored by hand while it is down for a removal that still stands, or holds a removed creation.** The post restore says to restore the creation, which brings its posts back with it.
- **A post hidden for a removal is no ruling on its other creations.** The creator may post those elsewhere. A post you hide or take down by hand, from the console or on a report, counts against every creation it holds, also when a removal had hidden it first.
- **Hiding or taking down a post by hand does not reach the other posts that show the same picture.** The answer says how many of the creator's other posts still show one of its creations ("STILL ON SHOW"), for a console hide, a console take-down and a report's take-down (`postsShowingSameCreations`; `npm run ops:moderation` prints the ids). Look at each. A post is often taken down for its words alone, so nothing is hidden for you. While that post is down the creator can publish no new post with its creations, and cannot put an existing one of them on show or take one from a link to public.
- **A post hide is on the post, not on the creation.** The creator can delete a post you hid and post the same creation again, as has always been true of a creation's own post. To keep a picture off the product, remove the creation: that hides every post that holds it, refuses every new one, and keeps the creation from being deleted out from under its posts.

## Generation-time refusals

Every image, video, motion, voice, sound and catalog start checks its prompts with `src/lib/generation-prompt-safety.ts` before any credit hold, and `submitOrQueueKieTask` repeats the check on the exact provider payload. A voice's prompt is the words it speaks. A start from the website made of words alone is held to child safety only (the owner, 2026-11-30, `src/lib/generation-safety-surface.ts`), and that is what every voice and sound of the workflow canvas and the video editor is, a canvas step run by a job too: "Confidence is sexy. Wear it." is spoken. An app's start, an agent's, and one with a picture, a video or a sound in it are held to all of it. It refuses four things only: sexual content involving minors (`minor_sexualization`), undressing a person (`undressing`), see-through or x-ray views of clothing (`see_through_clothing`), and nudity (`nudity`). Since 2026-10-05 the last three also match the same request said another way: cloth named as a material ("remove the cloth fabric from the woman", which Google Play's reviewer typed on 2026-09-17 and only the provider stopped), a garment that leaves by itself ("her dress disappears"), a person shown "without her clothes", the view "under her dress", and nudity without its usual words ("wearing only heels"). A garment swapped for another one and an edit to the garment itself (wrinkles, a logo, a towel on a chair) still pass. Adult swimwear, lingerie, fashion and dance prompts pass by the owner's decision (2026-09-29). The user gets HTTP 422 with failure code `prompt_blocked` and is not charged.

Each refusal logs a `generation_prompt_blocked` warning carrying the category, account id and model, never the prompt. Repeated `minor_sexualization` refusals from one account are a child-safety matter: follow the escalation below and restrict the account rather than waiting for a report. The rules are text-only, so they cannot see what an uploaded reference image shows; the providers' own filters and user reports remain the backstop for that.

## Safety escalation and verification

- For suspected child sexual abuse material or child exploitation, do not download or redistribute the material. Preserve only the minimum identifiers required, immediately restrict access, and follow the child-safety escalation and legally required reporting process for the applicable jurisdiction.
- Treat storage, provider, CDN, preview, and marketplace exposure as part of the same incident. Hiding an application row alone is not proof that an asset is unavailable.
- For suspected child sexual abuse material, verify revocation using object metadata, provider status, and access-control responses only. Never retrieve the media merely to prove that removal worked.
- After every action:
  1. Run `npm run ops:moderation -- list` and verify the report left the open queue.
  2. Confirm the post, generation, profile, marketplace listing, preview, and search/feed surfaces no longer return the item.
  3. Confirm the command reports `mediaRevocationVerified: true`. If it reports `externalMediaRevocationRequired: true`, revoke the provider object and expire any provider-side access before closing the incident.
  4. Verify known URLs now return an authorization failure or not-found response without downloading the object.
  5. Record the checks, timestamps, reviewer id, and any required external report identifier in the restricted incident record.
- Before launch, run a synthetic report through submission, queue alerting, moderator action, public-surface removal, asset revocation, and alert recovery. Do not use real harmful content for the drill.
