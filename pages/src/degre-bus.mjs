/**
 * DEGRE bus: the DEGRE widgets tell each other what they are doing.
 * Every Sauce window of the mod has the same origin, so a BroadcastChannel
 * reaches all of them (only the windows that are open, nothing stored).
 *
 * Messages: {type: 'mic', on: true|false} while the rider is speaking to
 * the chat (Chat Translate). The Radio goes silent and the chat stops
 * reading aloud, so the microphone hears only the rider.
 */

const channel = 'BroadcastChannel' in window ? new BroadcastChannel('degre-bus') : null;
const listeners = new Set();

if (channel) {
    channel.onmessage = ev => {
        for (const fn of listeners) {
            try {
                fn(ev.data || {});
            } catch (e) {
                console.error('[degre-bus]', e);
            }
        }
    };
}

export function send(msg) {
    channel?.postMessage(msg);
}

export function listen(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

// The mic can't stay "on" for others if its window dies mid-recording:
// receivers turn it off by themselves after this long
export const MIC_MAX_MS = 25000;
