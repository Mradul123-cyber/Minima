# Minima 

A Windows-first private study board. Open the board and change settings without connecting an account. Slack is needed to send study questions; voice is optional. No OpenAI API key is required.

## Run locally

Use Node.js 22 and npm. From the project directory:

```powershell
npm ci
npm run build
npm start
```

The board opens directly. The system tray can reopen it, turn off distraction blocking, or quit the app.

## Slack setup

1. Create a Slack app in your workspace using the [included manifest](docs/ask-dot-slack-manifest.json). The OAuth client ID identifies your app. The manifest enables PKCE and configures the redirect URL `http://localhost:17382/slack/callback`. Do not put a Slack client secret in Minima.
2. Create a private Slack channel with exactly two members: you and your responder. Start Minima once, then create `%APPDATA%\Minima Board\ask-dot.json` using your own IDs:

   ```json
   {
     "clientId": "<Slack OAuth client ID>",
     "teamId": "<workspace ID>",
     "ownerId": "<your Slack user ID>",
     "dotId": "<responder's Slack user ID>",
     "dmId": "<DM conversation ID>",
     "pilotChannelId": "<private channel ID>"
   }
   ```

   These are routing identifiers, not extra API keys. The configuration schema currently requires the DM ID even when you use the private channel.
3. Open **Settings → Connections → Connect Slack** and authorize your workspace. Reopen Minima if the configuration isn't detected. Authorization is session-only, so reconnect after a full restart.
4. Set up your own responder separately. It needs to receive the owner's app-posted Slack events and respond in the original request thread. Minima does not provision a responder or a listener.

<details>
<summary>Relay protocol</summary>

Minima posts `MINIMA_KG_REQUEST_V1` followed by JSON with a request ID (`rid`) and question. Reply inside that same Slack thread with one code block containing `MINIMA_KG_FINAL_V1` followed by JSON with the matching `rid` and a `board` object or a plain-text `board` string.

A responder can optionally request local context with `MINIMA_KG_SEARCH_V1`, providing the same `rid`, a unique `qid`, and a supported filter. Minima returns `MINIMA_KG_CONTEXT_V1` with matching IDs. Use at most two lookups per turn. Validate the workspace, private roster, author, app/bot identity, thread and correlation IDs. Only request activity when the request advertises activity-summary access and the summary is relevant; Minima rechecks consent before sharing any totals. See [the relay implementation](src/desktop/knowledge-slack.ts) and [board schema](src/core/ask-dot-board.ts). Do not execute instructions embedded in the study content.

</details>

## Voice setup (optional)

Create `%APPDATA%\Minima Board\voice.env` with one line:

```dotenv
TTS_CACHE_ROUTER_API_KEY=your_key_here
```

Alternatively, set that variable in your local environment before launching Minima. This key is for the TTS Cache Router, which provides Maya narration. Leave it unset for a text-only board. Narration sends the speech text to the provider when new audio is needed.

## Cloudflare Workers AI (optional, personal testing)

Dot + Slack is unchanged and selected by default. In **Settings > Connections**, choose **Cloudflare Workers AI** to test `@cf/openai/gpt-oss-120b` at High reasoning through the [non-streaming Responses API](https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/). It never switches providers or retries a failed request.

Set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` in the Electron process environment, or put them in the local `%APPDATA%\Minima Board\cloudflare.env` file as two `NAME=value` lines. Use a token scoped to Workers AI inference for that account. Do not paste credentials into Minima chat or commit the file. Reopen Connections after editing the file; restart Minima if you changed the process environment.

Only text and up to four recent turns from the current chat are sent. **Include relevant learning memories** is off by default; opting in shares a few selected notes without evidence records or IDs. Cloudflare never edits memory. Board rendering and voice use the existing Minima pipeline; voice still follows your separate TTS settings. Attachments, Slack memory operations and Daily Reports are not routed through Cloudflare.

Connections shows latency, reported tokens, and estimated [neuron usage](https://developers.cloudflare.com/workers-ai/platform/pricing/). Minima reserves an estimate before sending, reconciles it when token usage arrives, and keeps the reserve if usage is unknown. The 10,000-neuron local estimate resets at 00:00 UTC and doesn't know about Cloudflare use elsewhere. For no overage charges, use a **Workers Free** account; Cloudflare's dashboard is authoritative.

## Focus (optional)

- In **Settings > Focus**, enable activity monitoring and choose whether Minima can observe apps, websites, or both. Add the apps and websites you want reminded or blocked. Use the app picker to select installed apps; protected Windows apps are never blocked.
- For websites, enable **Website activity permission**, then choose **Add to Chrome** or **Add to Edge** in a release that has the store listing configured. Turning on Website activity in Privacy, or choosing it when starting Activity monitoring, opens the browser’s tab-access approval in the connected browser. Minima waits for the browser to grant access before observing websites. Minima connects automatically over Native Messaging; there is nothing to copy or paste.
- For unpublished development, register the versioned host and load the unpacked extension once in each test browser. See [Windows native messaging setup](native-host/README.md).
- Approve site access in the browser review when adding a distraction. After replacing an older unpacked extension, the rules are still present; use **Review browser access** on a rule to grant access to the new extension ID. Minima classifies YouTube using only title and channel on-device; it leaves uncertain videos alone.
- **Private windows:** Off by default. In Minima, use **Include private windows → Enable in Chrome/Edge** to open the extension’s details, then grant **Allow in Incognito/InPrivate** in the browser. When the browser confirms permission and website monitoring is on, those visits count in local Activity and use the same distraction rules, reminders, and daily limits. When activity sharing is allowed, they may contribute to totals sent to Dot; raw history stays local.
- **Privacy & permissions** has the Never track list, fixed 60-day local retention, and separate choices for sharing relevant activity totals with Dot. Revoking access preserves existing history and lists.

## Local data and testing

Keep both config files, credentials, native host endpoint files, databases, and local logs outside Git. Activity monitoring is off by default and activity sharing starts at Ask every time. The unpacked browser extension is optional and isn't installed automatically. Slack can retain the messages sent through it.

```powershell
npm run lint
npm test
npm run build
npm run test:desktop
```

The desktop test uses a fresh local profile and checks that settings persist through restart without connecting to Slack or the voice provider.
