import { useEffect, useRef, useState } from 'react';
import { Phone, PhoneOff, PhoneIncoming, Mic, MicOff, Headphones, HeadphoneOff, Users, Video, VideoOff, Volume2 } from 'lucide-react';
import { Avatar, StreamVideo, ScreenFullscreenButton, ShareScreenButton, formatDuration } from './ui.jsx';
import { startRingSound, stopRingSound } from './sound.js';
import { getUserVolume } from './volume.js';

export default function GroupCallDock({ call, incoming, participants = [], remoteScreens = {}, localScreenStream, remoteCameras = {}, localCameraStream, soundsOn, onAccept, onDecline, onHangup, onToggleMute, onToggleDeafen, onToggleShare, onToggleCamera, onSetPeerVolume }) {
  const [now, setNow] = useState(Date.now());
  const [showVolumes, setShowVolumes] = useState(false);
  const [volumes, setVolumes] = useState({});
  const dockRef = useRef(null);
  const remoteScreenRef = useRef(null);
  const localScreenRef = useRef(null);
  const remoteCameraRef = useRef(null);
  const localCameraRef = useRef(null);

  // Ring while an incoming group call waits for an answer, and while your outgoing call is still ringing.
  const incomingCallId = incoming?.callId || null;
  const outgoingRinging = !!(call && call.state === 'ringing');
  const outgoingCallId = call?.callId || null;
  useEffect(() => {
    if ((!incomingCallId && !outgoingRinging) || !soundsOn) return undefined;
    startRingSound('group');
    return () => stopRingSound();
  }, [incomingCallId, outgoingRinging, outgoingCallId, soundsOn]);

  // Tick the call duration.
  useEffect(() => {
    if (call?.state !== 'connected') return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [call?.state, call?.callId]);

  if (!incoming && !call) return null;

  if (incoming) {
    return (
      <div className="call-dock incoming group" role="dialog" aria-label="Incoming group call">
        <div className="call-kicker">
          <PhoneIncoming size={14} /> Incoming group call
        </div>
        <div className="call-person">
          <div className="call-avatar-wrap ringing">
            <span className="call-pulse" />
            <Avatar user={incoming.fromUser} size={62} />
          </div>
          <div className="call-person-text">
            <div className="call-name">{incoming.chatName || 'Group chat'}</div>
            <div className="call-sub">
              {incoming.fromUser.displayName} started a group call
            </div>
          </div>
        </div>
        <div className="call-actions">
          <button type="button" className="call-btn decline" onClick={onDecline} title="Decline call" aria-label="Decline call">
            <PhoneOff size={21} />
          </button>
          <button type="button" className="call-btn accept" onClick={onAccept} title="Join call" aria-label="Join call">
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
      : call.state === 'ringing'
        ? 'Calling members…'
        : call.state === 'connecting'
          ? 'Connecting…'
          : call.role === 'caller'
            ? 'Calling members…'
            : 'Connecting…';
  const others = participants.filter((p) => p.socketId !== call.selfSocketId);
  const shown = participants.slice(0, 4);
  const remoteShareEntry = Object.entries(remoteScreens).find(([socketId, stream]) => stream && socketId !== call.selfSocketId);
  const remoteShareUser = remoteShareEntry ? participants.find((p) => p.socketId === remoteShareEntry[0])?.user : null;
  const remoteShareStream = remoteShareEntry ? remoteShareEntry[1] : null;
  const remoteCameraEntry = Object.entries(remoteCameras).find(([socketId, stream]) => stream && socketId !== call.selfSocketId);
  const remoteCameraUser = remoteCameraEntry ? participants.find((p) => p.socketId === remoteCameraEntry[0])?.user : null;
  const remoteCameraStream = remoteCameraEntry ? remoteCameraEntry[1] : null;
  const volumeFor = (p) => volumes[p.userId] ?? Math.round(getUserVolume(p.userId) * 100);
  const changeVolume = (p, value) => {
    setVolumes((prev) => ({ ...prev, [p.userId]: value }));
    if (p.userId != null) onSetPeerVolume?.(p.socketId, p.userId, value / 100);
  };

  return (
    <div ref={dockRef} className={`call-dock active group ${call.state === 'connected' ? 'connected' : ''}`} role="dialog" aria-label={`Group call in ${call.chatName}`}>
      <ScreenFullscreenButton targetRef={dockRef} label="the group call" className="screen-fullscreen-btn call-fullscreen-btn" />
      <div className="call-kicker">{call.state === 'connected' ? 'Group call' : call.state === 'ringing' ? 'Calling…' : 'Connecting call…'}</div>
      <div className="call-person">
        <div className={`call-avatar-wrap ${call.state === 'connected' ? 'connected' : 'ringing'}`}>
          {call.state !== 'connected' && <span className="call-pulse" />}
          {shown.length > 0 ? (
            <div className="group-call-avatars">
              {shown.map((p, i) => (
                <Avatar key={p.socketId || `self-${i}`} user={p.user || { displayName: '?' }} size={shown.length > 1 ? 38 : 62} />
              ))}
            </div>
          ) : (
            <span className="group-call-avatar-icon"><Users size={30} /></span>
          )}
          {call.state === 'connected' && <span className="call-connected-dot" />}
        </div>
        <div className="call-person-text">
          <div className="call-name">{call.chatName || 'Group chat'}</div>
          <div className="call-sub call-timer">{statusText}</div>
          <div className="call-sub call-members-line">
            {others.length ? `${others.map((p) => p.user?.displayName || p.user?.username || 'Member').slice(0, 3).join(', ')}${others.length > 3 ? '…' : ''}` : 'Waiting for others…'}
          </div>
        </div>
      </div>
      {showVolumes && (
        <div className="call-volume-panel">
          <div className="call-volume-title">Person volume</div>
          {others.length === 0 && <div className="call-volume-empty">No one else is in the call yet.</div>}
          {others.map((p) => {
            const v = volumeFor(p);
            return (
              <div className="call-volume-row" key={p.socketId || p.userId}>
                <span className="call-volume-name">{p.user?.displayName || p.user?.username || 'Member'}</span>
                <input
                  type="range"
                  min="0"
                  max="100"
                  step="5"
                  value={v}
                  onChange={(e) => changeVolume(p, Number(e.target.value))}
                  aria-label={`Volume for ${p.user?.displayName || p.user?.username || 'member'}`}
                />
                <span className="call-volume-value">{v}%</span>
              </div>
            );
          })}
        </div>
      )}
      {(remoteCameraStream || localCameraStream) && (
        <div className="call-screen call-camera">
          {remoteCameraStream && (
            <div className="call-screen-main" ref={remoteCameraRef}>
              <StreamVideo stream={remoteCameraStream} className="call-screen-video call-camera-video" label="Member camera" />
              <ScreenFullscreenButton targetRef={remoteCameraRef} label="camera" />
              <span className="call-screen-label">{remoteCameraUser?.displayName || remoteCameraUser?.username || 'Someone'}&apos;s camera</span>
            </div>
          )}
          {localCameraStream && (
            <div className="call-screen-local" ref={localCameraRef}>
              <StreamVideo stream={localCameraStream} muted mirrored className="call-screen-video call-camera-video" label="Your camera" />
              <ScreenFullscreenButton targetRef={localCameraRef} label="your camera" />
              <span className="call-screen-label">Your camera</span>
            </div>
          )}
        </div>
      )}
      {(remoteShareStream || localScreenStream) && (
        <div className="call-screen">
          {remoteShareStream && (
            <div className="call-screen-main" ref={remoteScreenRef}>
              <StreamVideo stream={remoteShareStream} className="call-screen-video" label="Shared screen" />
              <ScreenFullscreenButton targetRef={remoteScreenRef} label="shared screen" />
              <span className="call-screen-label">{remoteShareUser?.displayName || remoteShareUser?.username || 'Someone'}&apos;s screen</span>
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
        <button type="button" className={`call-btn small ${showVolumes ? 'is-active' : ''}`} onClick={() => setShowVolumes((v) => !v)} title="Turn people down" aria-label="Turn people down" aria-pressed={showVolumes}>
          <Volume2 size={19} />
        </button>
        <button type="button" className={`call-btn small ${call.camera ? 'is-active' : ''}`} onClick={onToggleCamera} title={call.camera ? 'Turn off your camera' : 'Turn on your camera'} aria-label={call.camera ? 'Turn off your camera' : 'Turn on your camera'} aria-pressed={!!call.camera}>
          {call.camera ? <Video size={19} /> : <VideoOff size={19} />}
        </button>
        <ShareScreenButton sharing={!!call.sharing} onToggleShare={onToggleShare} className="call-btn small" />
        <button type="button" className="call-btn hangup" onClick={onHangup} title="Leave call" aria-label="Leave call">
          <PhoneOff size={20} />
        </button>
      </div>
    </div>
  );
}
