import { useEffect, useRef, useState } from 'react';
import { Phone, PhoneOff, PhoneIncoming, Mic, MicOff, Headphones, HeadphoneOff, ScreenShare, ScreenShareOff, Video, VideoOff } from 'lucide-react';
import { Avatar, StreamVideo, ScreenFullscreenButton, formatDuration } from './ui.jsx';
import { startRingSound, stopRingSound } from './sound.js';
import { applyAudioOutput } from './devices.js';

export default function CallDock({ call, incoming, remoteStream, localScreenStream, remoteScreenStream, localCameraStream, remoteCameraStream, soundsOn, onAccept, onDecline, onHangup, onToggleMute, onToggleDeafen, onToggleShare, onToggleCamera }) {
  const audioRef = useRef(null);
  const dockRef = useRef(null);
  const remoteScreenRef = useRef(null);
  const localScreenRef = useRef(null);
  const remoteCameraRef = useRef(null);
  const localCameraRef = useRef(null);
  const [now, setNow] = useState(Date.now());

  // Attach the remote WebRTC audio stream.
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    if (remoteStream) {
      if (el.srcObject !== remoteStream) el.srcObject = remoteStream;
      el.muted = !!call?.deafened;
      applyAudioOutput(el);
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
    if ((!incomingCallId && !outgoingRinging) || !soundsOn) return undefined;
    startRingSound('call');
    return () => stopRingSound();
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
    <div ref={dockRef} className={`call-dock active ${call.state === 'connected' ? 'connected' : ''}`} role="dialog" aria-label={`Voice call with ${call.peer.displayName}`}>
      <audio ref={audioRef} autoPlay />
      <ScreenFullscreenButton targetRef={dockRef} label="the call" className="screen-fullscreen-btn call-fullscreen-btn" />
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
      {(remoteCameraStream || localCameraStream) && (
        <div className="call-screen call-camera">
          {remoteCameraStream && (
            <div className="call-screen-main" ref={remoteCameraRef}>
              <StreamVideo stream={remoteCameraStream} className="call-screen-video call-camera-video" label={`${call.peer.displayName}'s camera`} />
              <ScreenFullscreenButton targetRef={remoteCameraRef} label={`${call.peer.displayName}'s camera`} />
              <span className="call-screen-label">{call.peer.displayName}&apos;s camera</span>
            </div>
          )}
          {localCameraStream && (
            <div className="call-screen-local" ref={localCameraRef}>
              <StreamVideo stream={localCameraStream} muted className="call-screen-video call-camera-video" label="Your camera" />
              <ScreenFullscreenButton targetRef={localCameraRef} label="your camera" />
              <span className="call-screen-label">Your camera</span>
            </div>
          )}
        </div>
      )}
      {(remoteScreenStream || localScreenStream) && (
        <div className="call-screen">
          {remoteScreenStream && (
            <div className="call-screen-main" ref={remoteScreenRef}>
              <StreamVideo stream={remoteScreenStream} className="call-screen-video" label={`${call.peer.displayName}'s screen`} />
              <ScreenFullscreenButton targetRef={remoteScreenRef} label={`${call.peer.displayName}'s screen`} />
              <span className="call-screen-label">{call.peer.displayName}&apos;s screen</span>
            </div>
          )}
          {localScreenStream && (
            <div className="call-screen-local" ref={localScreenRef}>
              <StreamVideo stream={localScreenStream} muted className="call-screen-video" label="Your screen" />
              <ScreenFullscreenButton targetRef={localScreenRef} label="your screen" />
              <span className="call-screen-label">Your screen</span>
            </div>
          )}
        </div>
      )}
      <div className="call-actions">
        <button type="button" className={`call-btn small ${muted ? 'is-active' : ''}`} onClick={onToggleMute} title={call.muted ? 'Unmute microphone' : 'Mute microphone'} aria-label={call.muted ? 'Unmute microphone' : 'Mute microphone'} aria-pressed={call.muted}>
          {muted ? <MicOff size={19} /> : <Mic size={19} />}
        </button>
        <button type="button" className={`call-btn small ${call.deafened ? 'is-active' : ''}`} onClick={onToggleDeafen} title={call.deafened ? 'Undeafen' : 'Deafen'} aria-label={call.deafened ? 'Undeafen' : 'Deafen'} aria-pressed={call.deafened}>
          {call.deafened ? <HeadphoneOff size={19} /> : <Headphones size={19} />}
        </button>
        <button type="button" className={`call-btn small ${call.camera ? 'is-active' : ''}`} onClick={onToggleCamera} title={call.camera ? 'Turn off your camera' : 'Turn on your camera'} aria-label={call.camera ? 'Turn off your camera' : 'Turn on your camera'} aria-pressed={!!call.camera}>
          {call.camera ? <Video size={19} /> : <VideoOff size={19} />}
        </button>
        <button type="button" className={`call-btn small ${call.sharing ? 'is-active' : ''}`} onClick={onToggleShare} title={call.sharing ? 'Stop sharing your screen' : 'Share your screen'} aria-label={call.sharing ? 'Stop sharing your screen' : 'Share your screen'} aria-pressed={!!call.sharing}>
          {call.sharing ? <ScreenShareOff size={19} /> : <ScreenShare size={19} />}
        </button>
        <button type="button" className="call-btn hangup" onClick={onHangup} title="Hang up" aria-label="Hang up">
          <PhoneOff size={20} />
        </button>
      </div>
    </div>
  );
}
