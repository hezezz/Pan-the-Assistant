# Pan · Antigravity quota tracker

## 1. Create Pan’s Antigravity side panel

Create a reusable MCP App named **Pan · Quota tracker**. Target the standalone **Antigravity App** and register an `aux_pane` entrypoint so Pan opens beside the conversation from **Plugins**. Use Google’s MCP Apps development reference to scaffold the local MCP server, plugin manifest, and single-file `ui://` resource. Connect the view to its own server with the MCP Apps bridge and support manual opening with empty tool arguments.

Keep the panel compact. Place Pan above the remaining quota and reset time. Show the selected model group and quota window, a **Refresh quota** button, and a small last-checked or sample-data label. At narrow widths, stack the controls in one column. The supported side panel is the integration target.

## 2. Build sample mode first

Make the panel usable offline with a sample data provider. Include cases for healthy quota, low quota, exhausted quota, a confirmed refill, count-only limits, and unavailable data. Clearly label all sample data. Keep the sample provider available after adding live data, and require an explicit switch between modes so an error never replaces a live number with a sample number.

## 3. Animate Pan

Reuse the existing Pan artwork. If the earlier browser preview is available, `Pan-quota-preview.html` contains Pan’s embedded sprite sheet and a working reference for the movements. Use the 192 × 208 pixel cells of the existing sheet. The idle, jumping, drooping, and waiting poses are in zero-indexed rows 0, 4, 5, and 6. Keep the same scale and baseline across poses. Add tears and the refill sparkle as overlays. If the artwork is missing, finish the sample tracker with a labeled stand-in and leave an asset slot for the original Pan.

| State | Trigger | Movement |
|---|---|---|
| Calm | More than 20% remains, or a count-only bucket has a positive balance | Gentle breathing with an occasional blink. Loop roughly every two seconds. |
| Sad | More than zero and at most 20% remains | Lower the head, let the ears droop, and hold briefly before a slow breath. Use a roughly two-second loop. |
| Crying | The source confirms zero remains | Close the eyes, add a small sob, and let two tears fall with a short stagger. After about two cycles, hold the sad pose with the **Quota exhausted** label. |
| Happy | A newer successful reading for the same bucket confirms a new reset window and more quota | One small hop and a sparkle over about 800 ms. Land and return to the current quota pose. |
| Waiting | No usable reading, or the last reading is stale | Tilt the head and bring the paws together. Use a subtle loop and display the data status next to Pan. |

Play celebration and crying sequences on entry to the state. Ordinary refreshes with the same result should preserve the current pose. A local countdown reaching zero, opening the panel, or switching buckets should never trigger a celebration. Honor reduced-motion settings with one still pose per state and the same status labels. Test movement and readability in the narrow side panel.

### Additional emotional reactions

Give Pan a broad, expandable emotional vocabulary. Human feelings vary and can overlap, so use these as expressive options rather than a complete list. Generate new poses and frames consistent with Pan’s existing artwork for expressions that do not yet have assets. Keep the original face, proportions, and plush texture.

| Feeling | Expression and movement |
|---|---|
| Joyful | Bright eyes, a smile, and a small bounce. |
| Excited | Quick little hops and an enthusiastic wave. |
| Content | Relaxed eyes, gentle breathing, and a soft smile. |
| Affectionate | Warm eyes, paws held together, and a gentle lean forward. |
| Grateful | A smile followed by a small bow. |
| Proud | Stands a little taller and lifts his paws. |
| Hopeful | Looks upward with bright eyes and a subtle sway. |
| Curious | Tilts his head and looks from side to side. |
| Surprised | Widens his eyes and makes a small backward hop. |
| Confused | Tilts his head, blinks, and raises a paw. |
| Thoughtful | Looks upward and rests a paw near his face. |
| Focused | Looks forward with a steady, gentle breathing loop. |
| Playful | Wiggles, waves, and makes a small sideways hop. |
| Shy | Looks down briefly, blushes, and peeks back up. |
| Embarrassed | Blushes, covers his face with his paws, then peeks out. |
| Nervous | Fidgets gently and glances to the side. |
| Worried | Tilts his ears downward and holds his paws close. |
| Afraid | Crouches slightly and widens his eyes. |
| Sad | Lowers his head and lets his ears droop. |
| Crying | Sobs softly as two tears fall, then rests in a sad pose. |
| Lonely | Looks around slowly and sits with lowered ears. |
| Disappointed | Sighs, looks down, and settles back into a resting pose. |
| Frustrated | Furrows his brows, makes a tiny foot tap, and exhales. |
| Angry | Furrows his brows and folds his paws briefly. |
| Bored | Blinks slowly, stretches, and looks around. |
| Tired | Yawns, droops gently, and closes his eyes briefly. |
| Relieved | Releases a small sigh and relaxes his posture. |
| Empathetic | Softens his eyes and gives a gentle nod. |
| Apologetic | Lowers his head and offers a small bow. |
| Calm | Blinks occasionally and breathes gently. |

Keep quota-driven reactions governed by the quota table above. Add a preview selector so each emotional animation can be reviewed without changing the quota. During conversation, choose reactions from the explicit interaction context and use a neutral listening or thinking pose when the meaning is unclear. Return to the quota pose after a brief reaction. Do not present a guessed emotion as a fact about the user.

## 4. Connect Google’s quota data

For eligible accounts, use the documented `agy usage --json` command with Antigravity CLI 1.5.22 or later. Keep the call in the local MCP server. Verify the installed version and response format using an authorized response, then make a sanitized fixture before implementing the parser. The command is unavailable with Gemini API-key sign-in. If live access is unavailable, finish and verify sample mode.

Run a fixed, read-only command with a timeout and no shell interpolation. Return only quota fields to the panel. Normalize each row to a stable bucket ID, model group, quota window, remaining percentage or count, reset time, and last successful refresh time. Keep windows separate. Select the first available bucket on initial load and preserve a valid user selection during refresh. Show count-only values as counts. Treat missing, malformed, or disabled readings as unavailable.

## 5. Handle refreshes and resets

Read quota when a live panel opens and when **Refresh quota** is selected. Combine overlapping refreshes into one request. Derive the countdown from the reported reset time. Once it reaches zero, show **Awaiting refresh** until the source returns a new reading. Display an unknown reset time as **Reset time unavailable**. If a refresh fails, keep the last known value visible with its timestamp and a **Stale data** label. If there is no prior reading, show **Quota unavailable** and keep refresh available.

## 6. Let Pan hear you and reply aloud

Add a **Talk to Pan** button in the side panel. Start listening only when the user activates it and show **Listening** while the microphone is active. Let the user finish speaking or select **Done**. End microphone capture, then show Pan’s answer in text and read it aloud. Include a **Stop speaking** control and return Pan to his current quota pose when the audio ends. Keep unsolicited quota announcements off by default.

| Voice state | Pan’s movement |
|---|---|
| Listening | Turns toward the user, tilts his head slightly, and keeps his mouth closed. |
| Thinking | Blinks once and briefly brings his paws together. |
| Speaking | Uses a small mouth movement while audio is playing, with an occasional nod. |

Use the same quota data and rules for spoken and typed questions. Start with questions such as “Pan, how much quota do I have left?” and “When does it reset?” Keep replies short and say when the information is sample data, stale, or unavailable. For example, “You have 14 percent left in this window. It resets in 42 minutes.”

Test microphone permissions, speech recognition, and speech playback inside the Antigravity side panel before enabling voice there. Prefer on-device recognition and a built-in synthetic voice where supported. Keep typed questions and visible replies available. If the panel cannot use the microphone, evaluate whether Antigravity’s built-in Voice mode can call Pan’s read-only quota tool in the same conversation and speak the answer. Confirm that route in the app before offering it. Enable Pan’s speaking animation only when his panel can observe actual playback.

Show a visible microphone indicator. Stop listening on cancel or when leaving the panel, and keep the microphone off while Pan speaks. Keep raw audio out of plugin storage and logs.

## 7. Verify the integration

1. Validate the plugin with Google’s documented local validation command and check the bundled resource against the host’s content security policy.
2. In an eligible Antigravity App installation, open **Pan · Quota tracker** from **Plugins** and confirm it renders beside the conversation. Check keyboard navigation, a narrow panel, and reduced motion.
3. Walk through all sample cases, including 21%, 20%, zero, a positive count-only limit, missing data, and a refill. Verify that tiny positive percentages display as **<1%** rather than appearing exhausted. Verify that repeated readings do not replay one-shot animations.
4. With eligible access, compare live quota and reset time against the official CLI output. Test a timeout, malformed response, stale data, switching windows, and a confirmed reset. Record sample, host, and live verification results separately.
5. Ask Pan a quota question aloud. Verify the microphone turns off before the reply, the visible and spoken answers agree, and the speaking pose ends with playback. Try blocked mic access, silent input, stopping playback, and reduced motion. Confirm typed questions still work.

## Official references

- [Antigravity MCP Apps and side-panel entrypoints](https://antigravity.google/docs/mcp-apps/)
- [Antigravity MCP Apps development](https://antigravity.google/docs/commands/mcp-app-development/)
- [Antigravity CLI quota reporting](https://antigravity.google/docs/cli/commands/usage/)
- [Antigravity eligibility and account requirements](https://antigravity.google/docs/faq/)
- [Antigravity Voice mode](https://antigravity.google/docs/voice-mode/)
- [Web Speech API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Speech_API)
