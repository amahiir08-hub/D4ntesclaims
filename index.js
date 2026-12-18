(() => {
    /*
     * D4NTES Ticket AutoClaim — Android (Revenge / Vendetta-compatible plugin)
     * New ticket in "Tickets help" -> open it -> press Claim (sent directly to Discord) -> send "wi".
     * Skips Claim while you still have another claimed ticket open.
     */
    const TARGET_GUILD_ID = "1376614588342341742";
    const TARGET_CATEGORY_NAME = "Tickets help";
    const WATCH_MS = 60 * 1000;
    const TAG = "[D4NTES Ticket]";

    const { metro, ui, plugin, storage: vdStorage, logger } = vendetta;
    const { findByProps, findByStoreName, common } = metro;
    const { FluxDispatcher, React, ReactNative } = common;
    const storage = plugin.storage;

    const ChannelStore = findByStoreName("ChannelStore");
    const AuthenticationStore = findByStoreName("AuthenticationStore");
    const SelectedChannelStore = findByStoreName("SelectedChannelStore");
    const RestAPI = findByProps("getAPIBaseURL", "post") || findByProps("get", "post", "put", "del");
    const MessageActions = common.messageUtil || findByProps("sendMessage", "receiveMessage");
    const NavRouter = findByProps("transitionToGuild");

    /* ---------- helpers ---------- */

    function log(...args) {
        try { logger.log(TAG, ...args); } catch { }
        try { console.log(TAG, ...args); } catch { }
    }

    function toast(text) {
        if (storage.showToasts === false) return;
        try { ui.toasts.showToast(text); } catch { }
    }

    // iOS ignores vibration patterns (one fixed buzz); Android gets the pattern.
    function vibrate() {
        if (!storage.vibrate) return;
        try {
            if (ReactNative.Platform && ReactNative.Platform.OS === "ios") ReactNative.Vibration.vibrate();
            else ReactNative.Vibration.vibrate([0, 200, 120, 200]);
        } catch { }
    }

    /* ---------- alert sound (played from a URL with Discord's own sound player) ---------- */
    const SOUND_ID = 73101;
    const SOUND_URL = "https://raw.githubusercontent.com/El-Mehdi-Taoufik/spear-sound/main/iphone-tone.mp3";
    let soundErrorShown = false;

    function soundManager() {
        return ReactNative.NativeModules && ReactNative.NativeModules.DCDSoundManager;
    }

    // One player is always prepared IN ADVANCE (at start, and again after each play).
    // The sound is never played unless its player finished preparing without error.
    let soundCounter = 0;
    let nextSound = null; // { id, ok }
    let preparing = false;

    function prepareNext() {
        if (storage.playSound === false || preparing) return;
        const SM = soundManager();
        if (!SM) {
            if (!soundErrorShown) { soundErrorShown = true; log("DCDSoundManager not found on this device"); toast("Sout ma kaykhdemch f had l'jihaz"); }
            return;
        }
        preparing = true;
        const id = SOUND_ID + (soundCounter++ % 20);
        try {
            SM.prepare(SOUND_URL, "music", id, (err, sound) => {
                preparing = false;
                if (err || !sound) {
                    log("sound prepare failed", err);
                    nextSound = null;
                    if (!soundErrorShown) { soundErrorShown = true; toast("Sout ma khdamch (prepare)"); }
                    return;
                }
                nextSound = { id, durationMs: Number(sound.duration) || 3000 };
            });
        } catch (e) {
            preparing = false;
            log("sound prepare threw", e);
        }
    }

    function playSound() {
        if (storage.playSound === false) return;
        const SM = soundManager();
        const ready = nextSound;
        if (!SM || !ready) {
            log("sound not ready, skipping this time");
            prepareNext();
            return;
        }
        nextSound = null;
        try {
            SM.play(ready.id);
        } catch (e) {
            log("sound play threw", e);
        }
        // Prepare the next player only after this one has finished.
        const wait = Math.min(Math.max(ready.durationMs > 100 ? ready.durationMs : ready.durationMs * 1000, 1000), 10000) + 500;
        setTimeout(prepareNext, wait);
    }

    function normalize(name) {
        return String(name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    }

    const TARGET_CATEGORY = normalize(TARGET_CATEGORY_NAME);

    function isTargetTicket(channel) {
        if (!channel || !channel.id || channel.guild_id !== TARGET_GUILD_ID || !channel.parent_id) return false;
        const category = ChannelStore.getChannel(channel.parent_id);
        return normalize(category && category.name) === TARGET_CATEGORY;
    }

    function channelAgeMs(id) {
        return Date.now() - (Math.floor(Number(id) / 4194304) + 1420070400000);
    }

    function buttonLabelText(c) {
        return String(c.label || "").replace(/\s+/g, " ").trim().toLowerCase();
    }

    function isClaimLabel(label) {
        if (!label || label.includes("unclaim")) return false;
        const words = label.replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
        return words === "claim" || words === "claim ticket" || words === "claim this ticket";
    }

    // Finds a clickable "Claim" button anywhere in the message (classic rows or Components V2).
    function findClaimButton(message) {
        let found;
        const walk = c => {
            if (!c || typeof c !== "object" || found) return;
            if (c.type === 2 && c.custom_id && !c.disabled && isClaimLabel(buttonLabelText(c))) {
                found = c;
                return;
            }
            (c.components || []).forEach(walk);
            if (c.accessory) walk(c.accessory);
        };
        (message && message.components || []).forEach(walk);
        return found;
    }

    function openChannel(channelId, messageId) {
        try {
            if (messageId && MessageActions && MessageActions.jumpToMessage) {
                MessageActions.jumpToMessage({ channelId, messageId, flash: true });
                return "jumpToMessage";
            }
        } catch (e) { log("jumpToMessage failed", e); }
        try {
            if (NavRouter && NavRouter.transitionToGuild) {
                NavRouter.transitionToGuild(TARGET_GUILD_ID, channelId, messageId);
                return "transitionToGuild";
            }
        } catch (e) { log("transitionToGuild failed", e); }
        return "none";
    }

    async function pressButton(message, button) {
        if (!RestAPI) throw new Error("RestAPI not found");
        await RestAPI.post({
            url: "/interactions",
            body: {
                type: 3,
                nonce: Date.now().toString(),
                guild_id: TARGET_GUILD_ID,
                channel_id: message.channel_id,
                message_flags: message.flags || 0,
                message_id: message.id,
                application_id: message.application_id || (message.author && message.author.id),
                session_id: AuthenticationStore.getSessionId(),
                data: { component_type: 2, custom_id: button.custom_id }
            }
        });
    }

    function sendText(channelId, content) {
        try {
            MessageActions.sendMessage(channelId, { content }, void 0, { nonce: Date.now().toString() });
            return true;
        } catch (e) {
            log("sendMessage failed", e);
            return false;
        }
    }

    // True if you are connected to a voice channel. If Discord's store cannot be read, do not block.
    function inVoice() {
        try {
            if (!SelectedChannelStore || !SelectedChannelStore.getVoiceChannelId) return true;
            return !!SelectedChannelStore.getVoiceChannelId();
        } catch { return true; }
    }

    /* ---------- "already have a claimed ticket" ---------- */

    function activeList() {
        return Array.isArray(storage.activeTickets) ? storage.activeTickets : [];
    }

    function markActive(id) {
        if (!activeList().includes(id)) storage.activeTickets = [...activeList(), id];
    }

    function clearActive(id, reason) {
        if (!activeList().includes(id)) return;
        storage.activeTickets = activeList().filter(x => x !== id);
        log("ticket free again:", id, reason);
    }

    function busyWithOther(channelId) {
        for (const id of activeList()) {
            const ch = ChannelStore.getChannel(id);
            if (!ch) clearActive(id, "deleted");
            else if (!isTargetTicket(ch)) clearActive(id, "moved out of category");
        }
        return activeList().find(id => id !== channelId);
    }

    const sleep = ms => new Promise(r => setTimeout(r, ms));

    // Delay (ms) before pressing Claim. Set in the plugin settings, capped at 2000.
    function claimDelay() {
        const n = Number(storage.claimDelay);
        return Number.isFinite(n) ? Math.min(Math.max(n, 0), 2000) : 0;
    }

    /* ---------- main flow ---------- */

    const watching = new Map(); // channelId -> expiry time
    const handled = new Set();

    async function claimFrom(message) {
        const button = findClaimButton(message);
        if (!button) return false;
        const channelId = message.channel_id;
        watching.delete(channelId);

        if (storage.requireVoice && !inVoice()) {
            log("not claiming", channelId, "- not in a voice channel");
            toast("Ma drtch Claim: nta machi f voice");
            return true;
        }

        if (storage.skipIfBusy) {
            const other = busyWithOther(channelId);
            if (other) {
                log("not claiming", channelId, "- busy with", other);
                toast("Ma drtch Claim: 3ndek ticket dija");
                return true;
            }
        }

        // Press Claim right away (request is sent before anything else runs).
        const delay = claimDelay();
        const pressing = delay > 0 ? sleep(delay).then(() => pressButton(message, button)) : pressButton(message, button);

        // Second jump, straight to the Claim message (backup if the first jump did not work).
        if (storage.autoJump) {
            setTimeout(() => {
                try { MessageActions.jumpToMessage({ channelId, messageId: message.id, flash: false }); } catch { }
            }, 0);
        }

        try {
            await pressing;
            if (storage.autoMessage) {
                const text = String(storage.messageContent || "").trim();
                if (text) sendText(channelId, text);
            }
            markActive(channelId);
            toast("Claim tdar ✅");
        } catch (e) {
            log("claim failed", e);
            toast("Claim ma tdarch ❌ (" + (e && (e.status || e.message) || "error") + ")");
        }
        return true;
    }

    async function scanRecent(channelId) {
        if (!RestAPI) return;
        try {
            const res = await RestAPI.get({ url: `/channels/${channelId}/messages`, query: { limit: 10 } });
            for (const m of (res && res.body) || []) {
                if (!watching.has(channelId)) return;
                if (await claimFrom({ ...m, channel_id: m.channel_id || channelId })) return;
            }
        } catch (e) { log("could not read ticket messages", e); }
    }

    function handleNewTicket(channel) {
        if (handled.has(channel.id)) return;
        handled.add(channel.id);

        // Claim path first: nothing below may delay it.
        if (storage.autoClaim) {
            watching.set(channel.id, Date.now() + WATCH_MS);
            scanRecent(channel.id);
        }

        // Run sound + jump after Discord finishes delivering this event (never inside its dispatch).
        setTimeout(() => {
            if (storage.autoJump) {
                try { openChannel(channel.id); } catch (e) { log("jump error", e); }
            }
            // Sound starts a moment after the jump so it never slows it down.
            setTimeout(() => { try { playSound(); } catch (e) { log("sound error", e); } }, 250);
        }, 0);

        vibrate();
        toast("Ticket jdid 🎫");
    }

    /* ---------- flux handlers ---------- */

    function onChannelCreate({ channel }) {
        if (isTargetTicket(channel)) handleNewTicket(channel);
    }

    function onChannelUpdates({ channels }) {
        for (const channel of channels || []) {
            if (!channel) continue;
            if (activeList().includes(channel.id) && !isTargetTicket(channel)) clearActive(channel.id, "moved out of category");
            if (isTargetTicket(channel) && !handled.has(channel.id) && channelAgeMs(channel.id) < 2 * 60 * 1000) {
                handleNewTicket(channel);
            }
        }
    }

    function onChannelDelete({ channel }) {
        if (channel && channel.id) clearActive(channel.id, "deleted");
    }

    function onMessageCreate({ message, optimistic }) {
        if (optimistic || !message) return;
        const cid = message.channel_id;
        if (!watching.has(cid)) {
            // Fast path: the Claim message arrived before/without a channel event.
            if (!storage.autoClaim || handled.has(cid) || !findClaimButton(message)) return;
            const ch = ChannelStore.getChannel(cid);
            if (!isTargetTicket(ch) || channelAgeMs(cid) > 2 * 60 * 1000) return;
            handleNewTicket(ch);
        } else if (Date.now() > watching.get(cid)) {
            watching.delete(cid);
            return;
        }
        claimFrom(message);
    }

    const subs = [
        ["CHANNEL_CREATE", onChannelCreate],
        ["CHANNEL_UPDATES", onChannelUpdates],
        ["CHANNEL_DELETE", onChannelDelete],
        ["MESSAGE_CREATE", onMessageCreate]
    ];

    /* ---------- settings page ---------- */

    function Settings() {
        vdStorage.useProxy(storage);
        const { FormSection, FormSwitchRow, FormInput, FormRow, FormText } = ui.components.Forms;
        const h = React.createElement;
        const sw = (key, label, sub) => h(FormSwitchRow, {
            label, subLabel: sub, value: !!storage[key], onValueChange: v => { storage[key] = v; }
        });
        return h(ReactNative.ScrollView, { style: { flex: 1 } },
            h(FormSection, { title: "D4NTES Ticket AutoClaim" },
                sw("autoJump", "Auto Jump", "Open new tickets in Tickets help"),
                sw("autoClaim", "Auto Claim", "Press Claim in the new ticket"),
                h(FormInput, {
                    title: "Claim Delay (ms)", placeholder: "0 - 2000", keyboardType: "numeric",
                    value: String(storage.claimDelay ?? 0),
                    onChange: v => { storage.claimDelay = String(v).replace(/[^0-9]/g, ""); }
                }),
                sw("requireVoice", "Only In Voice", "Claim only while you are in a voice channel"),
                sw("skipIfBusy", "Skip If Busy", "No Claim while you still have a claimed ticket open"),
                sw("autoMessage", "Auto Message", "Send the message below after Claim"),
                h(FormInput, {
                    title: "Message", value: String(storage.messageContent ?? ""),
                    onChange: v => { storage.messageContent = v; }
                }),
                sw("vibrate", "Vibrate", "Vibrate when a new ticket arrives"),
                sw("playSound", "Sound", "Play the alert sound when a new ticket arrives"),
                sw("showToasts", "Toasts", "Show small messages (Claim done / skipped / failed)")
            ),
            h(FormSection, { title: "Busy" },
                h(FormText, null, "Your claimed tickets: " + (activeList().length ? activeList().join(", ") : "none")),
                h(FormRow, {
                    label: "Reset: I am free now",
                    subLabel: "Use this if a ticket was closed but the plugin still thinks you are busy",
                    onPress: () => { storage.activeTickets = []; ui.toasts.showToast("Reset ✅"); }
                })
            )
        );
    }

    return {
        onLoad() {
            const defaults = {
                autoJump: true, autoClaim: true, claimDelay: 500, requireVoice: true, skipIfBusy: true, autoMessage: true,
                messageContent: "wi", vibrate: true, playSound: true, showToasts: true, activeTickets: []
            };
            for (const [k, v] of Object.entries(defaults)) if (storage[k] === undefined) storage[k] = v;
            prepareNext();

            for (const [event, fn] of subs) FluxDispatcher.subscribe(event, fn);
            log("started; RestAPI:", !!RestAPI, "MessageActions:", !!MessageActions);
            if (!RestAPI) toast("D4NTES Ticket: RestAPI ma tl9atch, Claim ma ghadich ykhdem");
        },
        onUnload() {
            for (const [event, fn] of subs) FluxDispatcher.unsubscribe(event, fn);
            watching.clear();
        },
        settings: Settings
    };
})()
