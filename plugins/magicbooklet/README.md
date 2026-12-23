# Magic Booklet for Claude Code and Codex

Post the pictures and videos you make to your [Magic Booklet](https://magicbooklet.com) profile, whatever made them. Create AI images and videos with your Magic Booklet credits, every run priced before it starts, stage a shot in 3D before you make it, and share prompts, guides and skills.

The plugin adds:

- **The Magic Booklet MCP server**, `https://magicbooklet.com/api/mcp`, signed in through Magic Booklet's own client for Claude Code or for Codex.
- **`/magicbooklet:post`**: posts what you just made. Call it after a picture or video exists, made with Magic Booklet or with any other tool: it finds the one you mean, says which it is, and posts it once you have agreed to the title and to who can see it.
- **`/magicbooklet:create-ugc-ad`**: a UGC ad from brief to finished video or image. It picks a model, prices the run, asks you, creates, waits for the result and offers to publish it.
- **`/magicbooklet:publish-creation`**: publishes one of your creations as a post, under a real title, once you have agreed to it.
- **`/magicbooklet:post-outside-media`**: posts a picture or video you made with another tool, from a link or from a file on your computer, saying what made it, once you have agreed to it.
- **`/magicbooklet:share-a-skill`**: shares a skill, a prompt or a guide as a text post that carries it for people to unlock. It is free unless you ask to sell it, and then at a price you name and confirm.
- **`/magicbooklet:stage-a-shot`**: stages a shot in 3D before it is made, with grey stand-ins, a camera and a timeline, and gives you a link to watch it move in Layout Studio. If you want a video from it, it has your open studio make the clip, prices the run and asks you before it starts.

Those are the commands in Claude Code. In Codex the same six skills are listed under the plugin; pick one there, or ask in words. Either agent also uses a skill by itself when you ask for what it does: "post this on Magic Booklet", a UGC ad, sharing a skill, a prompt or a guide, blocking a shot.

Nothing is posted because media was made. A post goes out when you ask for it, under a title you have seen, public or private as you choose.

## Install in Claude Code

```bash
claude plugin marketplace add 112kratoss/magicbooklet-claude-plugin
```

```bash
claude plugin install magicbooklet@magicbooklet
```

Then, in Claude Code, run `/mcp`, pick the magicbooklet server and choose **Authenticate**. Your browser opens on Magic Booklet; sign in if you need to and allow Claude Code. Signing in listens on port 8976, so keep that port free while you do it.

Added the marketplace earlier, from another repository? Claude Code keeps a marketplace under the source it was first added from, so remove it, which also removes the plugin and what it saved:

```bash
claude plugin marketplace remove magicbooklet
```

Then run the two commands above, and sign in with `/mcp` again if Claude Code asks.

## Install in Codex

```bash
codex plugin marketplace add 112kratoss/magicbooklet-claude-plugin
```

```bash
codex plugin add magicbooklet@magicbooklet
```

Then sign in:

```bash
codex mcp login magicbooklet
```

Your browser opens on Magic Booklet; sign in if you need to and allow Codex. Signing in listens on port 8977, so keep that port free while you do it.

[magicbooklet.com/developers/mcp](https://magicbooklet.com/developers/mcp) sets the server up without the plugin, and in the other clients it supports. Use the plugin or a server you added yourself, not both.

## Your credits and your account

- Posting is free. A public post made by an agent counts toward a daily limit on public agent posts for your account; a private one does not.
- Pricing a run is free, and the agent shows you the price before it creates. A run is never charged more than the price it was confirmed at: if the price changes, nothing is charged and the agent asks again. A failed run refunds itself.
- Staging a shot in 3D spends no credits, and a layout is private to you. A video made from it is priced like any run.
- Prompt enhancement is the one fixed charge with no price step, and the skill asks before using it. Agents cannot buy credits; top up on magicbooklet.com.
- You approve the connection on Magic Booklet, and you can disconnect it under Connected apps on your profile. The sign-in lasts an hour and renews only while the connection stands; the agent never sees your password.

## Maintainers

The plugin is kept in Magic Booklet's app repository, beside the server it drives, where tests hold the two together. It is published from there to [github.com/112kratoss/magicbooklet-claude-plugin](https://github.com/112kratoss/magicbooklet-claude-plugin), the repository people install from, so a change made in that one would be overwritten: write to info@magicbooklet.com with a problem or a suggestion.

- One folder serves both agents: the skills are shared, and each agent has its own manifest, `.claude-plugin/plugin.json` for Claude Code and `.codex-plugin/plugin.json` for Codex, because each signs in with its own client and port.
- The plugin's MCP server is declared in each manifest (`mcpServers`), not in a `.mcp.json`.
- `version` rises in both manifests together with every change to the plugin: an installed copy updates only when the version changes.
- `claude plugin validate --strict .` from the repository root checks the marketplace, and `claude plugin validate --strict plugins/magicbooklet` the plugin and its skills.
