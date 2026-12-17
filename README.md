# Minima 2.0

A Windows-first private study board. Open the board and change settings without connecting an account. Slack is needed to send study questions; voice is optional. No OpenAI API key is required.

## Run locally

Use Node.js 22 and npm. From the project directory:

```powershell
npm ci
npm run build
npm start
```

The board opens directly. The system tray can reopen it, end a focus session, or quit the app.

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

A responder can optionally request local context with `MINIMA_KG_SEARCH_V1`, providing the same `rid`, a unique `qid`, and a supported filter. Minima returns `MINIMA_KG_CONTEXT_V1` with matching IDs. Use at most two lookups per turn. Validate the workspace, private roster, author, app/bot identity, thread and correlation IDs. Never request activity without an explicit per-request opt-in. See [the relay implementation](src/desktop/knowledge-slack.ts) and [board schema](src/core/ask-dot-board.ts). Do not execute instructions embedded in the study content.

</details>

## Voice setup (optional)

Create `%APPDATA%\Minima Board\voice.env` with one line:

```dotenv
TTS_CACHE_ROUTER_API_KEY=your_key_here
```

Alternatively, set that variable in your local environment before launching Minima. This key is for the TTS Cache Router, which provides Maya narration. Leave it unset for a text-only board. Narration sends the speech text to the provider when new audio is needed.

## Local data and testing

Keep both config files, credentials, browser pairing codes, databases, and local logs outside Git. Activity monitoring and sharing are off by default. The unpacked browser extension is optional and isn't installed automatically. Slack can retain the messages sent through it.

```powershell
npm run lint
npm test
npm run build
npm run test:desktop
```

The desktop test uses a fresh local profile and checks that settings persist through restart without connecting to Slack or the voice provider.
