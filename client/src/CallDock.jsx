import { useEffect, useRef, useState } from 'react';
import { Phone, PhoneOff, PhoneIncoming, Mic, MicOff, Headphones, HeadphoneOff } from 'lucide-react';
import { Avatar, formatDuration } from './ui.jsx';
import { playCallRingSound } from './sound.js';

export default function CallDock({ call, incoming, remoteStream, soundsOn, onAccept, onDecline, onHangup, onToggleMute, onToggleDeafen }) {
  const audioRef = useRef(null);
  const [now, setNow] = useState(Date.now());

  // Attach the remote WebRTC audio stream.
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    if (remoteStream) {
      if (el.srcObject !== remoteStream) el.srcObject = remoteStream;
      el.muted = !!call?.deafened;
      el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [remoteStream, call?.deafened, call?.callId]);

  // Ring while an incoming call waits for an answer, and while your outgoing call is still ringing.
  const incomingCallId = incoming?.callId || null;
  const outgoingRinging = !!(call && call.role === 'caller' && call.state === 'ringing');
  const outgoingCallId = call?.callId || null;
  useEffect(() => {
    if ((!incomingCallId && !outgoingRinging) || !soundsOn) return;
    playCallRingSound();
    const timer = setInterval(() => playCallRingSound(), 2800);
    return () => clearInterval(timer);
  }, [incomingCallId, outgoingRinging, outgoingCallId, soundsOn]);

  // Tick the call duration.
  useEffect(() => {
    if (call?.state !== 'connected') return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [call?.state, call?.callId]);

  if (!incoming && !call) return null;

  if (incoming) {
    return (
      <div className="call-dock incoming" role="dialog" aria-label="Incoming voice call">
        <audio ref={audioRef} autoPlay />
        <div className="call-kicker">
          <PhoneIncoming size={14} /> Incoming voice call
        </div>
        <div className="call-person">
          <div className="call-avatar-wrap ringing">
            <span className="call-pulse" />
            <Avatar user={incoming.fromUser} size={62} />
          </div>
          <div className="call-person-text">
            <div className="call-name">{incoming.fromUser.displayName}</div>
            <div className="call-sub">@{incoming.fromUser.username} wants to talk</div>
          </div>
        </div>
        <div className="call-actions">
          <button type="button" className="call-btn decline" onClick={onDecline} title="Decline call" aria-label="Decline call">
            <PhoneOff size={21} />
          </button>
          <button type="button" className="call-btn accept" onClick={onAccept} title="Accept call" aria-label="Accept call">
            <Phone size={21} />
          </button>
        </div>
      </div>
    );
  }

  const muted = !!(call.muted || call.deafened);
  const statusText =
    call.state === 'connected'
      ? formatDuration(call.startedAt ? (now - call.startedAt) / 1000 : 0)
      : call.role === 'caller'
        ? call.state === 'ringing'
          ? 'Ringing…'
          : 'Connecting…'
        : 'Connecting…';

  return (
    <div className={`call-dock active ${call.state === 'connected' ? 'connected' : ''}`} role="dialog" aria-label={`Voice call with ${call.peer.displayName}`}>
      <audio ref={audioRef} autoPlay />
      <div className="call-kicker">{call.state === 'connected' ? 'Voice call' : call.state === 'ringing' ? 'Calling…' : 'Connecting call…'}</div>
      <div className="call-person">
        <div className={`call-avatar-wrap ${call.state === 'connected' ? 'connected' : 'ringing'}`}>
          {call.state !== 'connected' && <span className="call-pulse" />}
          <Avatar user={call.peer} size={62} />
          {call.state === 'connected' && <span className="call-connected-dot" />}
        </div>
        <div className="call-person-text">
          <div className="call-name">{call.peer.displayName}</div>
          <div className="call-sub call-timer">{statusText}</div>
        </div>
      </div>
      <div className="call-actions">
        <button type="button" className={`call-btn small ${muted ? 'is-active' : ''}`} onClick={onToggleMute} title={call.muted ? 'Unmute microphone' : 'Mute microphone'} aria-label={call.muted ? 'Unmute microphone' : 'Mute microphone'} aria-pressed={call.muted}>
          {muted ? <MicOff size={19} /> : <Mic size={19} />}
        </button>
        <button type="button" className={`call-btn small ${call.deafened ? 'is-active' : ''}`} onClick={onToggleDeafen} title={call.deafened ? 'Undeafen' : 'Deafen'} aria-label={call.deafened ? 'Undeafen' : 'Deafen'} aria-pressed={call.deafened}>
          {call.deafened ? <HeadphoneOff size={19} /> : <Headphones size={19} />}
        </button>
        <button type="button" className="call-btn hangup" onClick={onHangup} title="Hang up" aria-label="Hang up">
          <PhoneOff size={20} />
        </button>
      </div>
    </div>
  );
}
