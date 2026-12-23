---
name: create-ugc-ad
description: Make a UGC-style ad video or image on Magic Booklet from a product brief, with the person's credits, then offer to publish it. Use when the person asks for a UGC ad, a product video, a hook or an ad creative made with Magic Booklet.
allowed-tools:
  - mcp__plugin_magicbooklet_magicbooklet__list_models
  - mcp__plugin_magicbooklet_magicbooklet__get_model
  - mcp__plugin_magicbooklet_magicbooklet__quote_generation
  - mcp__plugin_magicbooklet_magicbooklet__get_generation
  - mcp__plugin_magicbooklet_magicbooklet__list_creations
---

# Create a UGC ad with Magic Booklet

Turn the person's brief into a finished video or image on their Magic Booklet account. Every run spends their credits, so price it first and start nothing they have not agreed to at that price.

If the Magic Booklet tools are missing, the server is not connected or not signed in. In Claude Code, tell the person to run `/mcp`, pick the magicbooklet server and choose Authenticate. In Codex, tell them to run `codex mcp login magicbooklet` in a terminal. Any other client is set up at magicbooklet.com/developers/mcp.

## 1. The brief

Ask only for what is missing: the product, who the ad is for, the hook (the first one or two seconds), the format (a vertical 9:16 video unless they say otherwise, or a still), the length, and any product photo to start from. A starting image must be one of their own. For one of their creations, find it with `list_creations`, then call `get_generation` on it and pass the output URL that answer gives: not the preview or the page link `list_creations` shows. For a file of theirs, stage it with `upload_input` (by its link, or for a file on this machine after `request_upload` and the upload command it gives) and pass the input that answer names, its `url` with its `storage_path`. Other web addresses are refused.

## 2. The model

Call `list_models` with `kind` set to `video` or `image` and keep its `catalog_revision`. Pick a model that fits the brief (`defaults` names the one each kind opens on), then call `get_model` for its settings and inputs. Tell the person which model you chose in one line, and let them pick another.

## 3. The prompt

Write the prompt yourself, in the model's idiom: the product and the person holding or using it, the setting and the light, the camera and its movement, and the hook in the opening beat. Phone-camera realism reads as UGC; studio polish reads as stock. `enhance_prompt` rewrites a prompt for the model, but each call charges a fixed amount with no quote, so ask before you use it.

## 4. The price, then the question

Call `quote_generation` with the kind, `model_id`, settings and `input_counts` you will create with. Quoting is free. Tell the person the cost (`cost_credits`) and their balance (`balance_credits`), and wait for a clear yes. If `affordable` is false, say how many credits they are short and that they can top up on magicbooklet.com. Never try to sell them credits.

## 5. Create

Only after the yes, call `create_media` with:

- the quote's `cost_credits` as `expected_cost_credits`, and its `catalog_revision`;
- a UUID you mint as `idempotency_key`. Reuse it only to repeat exactly the same call, as after a timeout or a dropped connection, when the run may have started: a new key would start and charge a second run.

If the answer is `COST_CHANGED`, that call charged nothing: tell the person the new price and ask again before you create at it. If you change the length, the shape, the resolution or the model for any reason, quote again and ask again too: `expected_cost_credits` stops a higher price, not another image or video than the one they agreed to. `INSUFFICIENT_CREDITS` states the shortfall.

When the first call with a key is refused or answered `COST_CHANGED`, it started nothing, so the changed call gets a new key: the old one is tied to the call it came with. If no answer came, or the answer says a run may have started or is starting, or it is `UNAVAILABLE` and does not ask for a new key, there may be a run and it may be charged: repeat the call unchanged, every `url` in it as it was, even one that has run out. If an answer gives a `generation_id`, follow that run with `get_generation` instead.

If the repeat says the run is starting, wait half a minute and send it again, unchanged. If it is refused for another reason, wait two minutes, then look with `list_creations` for a run created since your first call, on its model and at its cost or less (`get_generation` gives its whole prompt). Start another only if there is none, or it failed.

## 6. Wait

Call `get_generation` with the `generation_id` and `wait_seconds` 30, and again while `settled` is false. Images finish within a minute and videos take a few minutes, so tell the person it is running rather than going quiet. A failed run gives its credits back by itself: say why it failed and offer a change.

## 7. Deliver, then offer to publish

Give the person the permanent magicbooklet.com link (the signed media URL expires within the hour). Then offer to publish it as a post, and if they want to, follow the publish-creation skill. Never publish without their yes.
