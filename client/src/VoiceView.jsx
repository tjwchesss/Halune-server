import { useRef, useState } from 'react';
import { ArrowLeft, Volume2, Mic, MicOff, Headphones, HeadphoneOff, PhoneOff, Users, PhoneCall, AudioLines, ScreenShare, Video, VideoOff } from 'lucide-react';
import { Avatar, StreamVideo, ScreenFullscreenButton, ShareScreenButton, Spinner, getPresence, STATUS_META } from './ui.jsx';
import { getUserVolume } from './volume.js';

function VoiceTileScreen({ stream, muted, label, tag, camera = false, mirror = false }) {
  const boxRef = useRef(null);
  return (
    <div className="voice-tile-screen" ref={boxRef}>
      <StreamVideo stream={stream} muted={muted} mirrored={mirror} className="voice-tile-video" label={label} />
      <ScreenFullscreenButton targetRef={boxRef} label={label} />
      <span className="voice-tile-screen-tag">
        {camera ? <Video size={12} /> : <ScreenShare size={12} />} {tag}
      </span>
    </div>
  );
}

export default function VoiceView({
  channel,
  server,
  user,
  voice,
  voiceStates,
  presence,
  presenceReady,
  onJoin,
  onLeave,
  onToggleMute,
  onToggleDeafen,
  remoteScreens = {},
  localScreenStream,
  remoteCameras = {},
  localCameraStream,
  onToggleShare,
  onToggleCamera,
  onSetPeerVolume,
  onOpenProfile,
  memberList = null,
  showMembers,
  onToggleMembers,
  onBack,
}) {
  const participants = voiceStates?.[channel.id] || [];
  const connectedHere = voice?.channelId === channel.id;
  const connectedElsewhere = !!voice && !connectedHere;
  const muted = !!(voice?.muted || voice?.deafened);
  const [volumes, setVolumes] = useState({});
  const volumeFor = (p) => volumes[p.userId] ?? Math.round(getUserVolume(p.userId) * 100);
  const changeVolume = (p, value) => {
    setVolumes((prev) => ({ ...prev, [p.userId]: value }));
    if (p.userId != null) onSetPeerVolume?.(p.socketId, p.userId, value / 100);
  };

  return (
    <div className="chat-shell">
      <div className="chat-main voice-main">
        <header className="chat-header">
          {onBack && (
            <button type="button" className="icon-btn mobile-back-btn" onClick={onBack} aria-label="Back to the list" title="Back">
              <ArrowLeft size={20} />
            </button>
          )}
          <div className="chat-header-main">
            <span className="chat-header-icon voice-header-icon">
              <Volume2 size={22} />
            </span>
            <h2 className="chat-header-name">{channel.name}</h2>
            <span className="chat-header-tag">Voice channel</span>
          </div>
          <div className="chat-header-actions">
            <button type="button" className={`btn btn-soft btn-sm members-toggle ${showMembers ? 'active' : ''}`} onClick={onToggleMembers} title={showMembers ? 'Hide member list' : 'Show member list'}>
              <Users size={17} />
              <span>{server?.memberCount ?? ''}</span>
            </button>
          </div>
        </header>

        <div className="voice-scroll">
          <div className="voice-inner">
            <section className={`voice-hero ${connectedHere ? 'is-connected' : ''}`}>
              <div className="voice-hero-icon">
                <Volume2 size={34} />
              </div>
              <div className="voice-hero-text">
                <h1>{channel.name}</h1>
                <p>
                  {participants.length === 0
                    ? 'No one is in the call yet. Be the first to hop in.'
                    : `${participants.length} ${participants.length === 1 ? 'person is' : 'people are'} in this call right now.`}
                </p>
                <div className="voice-hero-meta">
                  <span className="voice-pill">
                    <AudioLines size={14} /> Peer-to-peer audio
                  </span>
                  {connectedHere && (
                    <span className="voice-pill voice-pill-live">
                      <span className="live-dot" /> You are connected
                    </span>
                  )}
                </div>
              </div>
              <div className="voice-hero-actions">
                {connectedHere ? (
                  <>
                    <button type="button" className={`voice-control ${voice.muted ? 'off' : ''}`} onClick={onToggleMute} title={voice.muted ? 'Unmute microphone' : 'Mute microphone'}>
                      {voice.muted ? <MicOff size={19} /> : <Mic size={19} />}
                      <span>{voice.muted ? 'Unmute' : 'Mute'}</span>
                    </button>
                    <button type="button" className={`voice-control ${voice.deafened ? 'off' : ''}`} onClick={onToggleDeafen} title={voice.deafened ? 'Undeafen' : 'Deafen'}>
                      {voice.deafened ? <HeadphoneOff size={19} /> : <Headphones size={19} />}
                      <span>{voice.deafened ? 'Undeafen' : 'Deafen'}</span>
                    </button>
                    <button type="button" className={`voice-control ${voice.camera ? 'off' : ''}`} onClick={onToggleCamera} title={voice.camera ? 'Turn off your camera' : 'Turn on your camera'}>
                      {voice.camera ? <Video size={19} /> : <VideoOff size={19} />}
                      <span>{voice.camera ? 'Stop camera' : 'Camera'}</span>
                    </button>
                    <ShareScreenButton sharing={!!voice.sharing} onToggleShare={onToggleShare} className={`voice-control ${voice.sharing ? 'off' : ''}`} labeled />
                    <button type="button" className="btn btn-danger-soft voice-leave-btn" onClick={onLeave}>
                      <PhoneOff size={18} /> Leave voice
                    </button>
                  </>
                ) : (
                  <button type="button" className="btn btn-primary btn-lg" onClick={() => onJoin(channel, server)}>
                    <PhoneCall size={18} /> {connectedElsewhere ? 'Switch to this channel' : 'Join voice'}
                  </button>
                )}
              </div>
            </section>

            {connectedHere && muted && <div className="voice-note">Your microphone is muted. Others cannot hear you until you unmute.</div>}
            {connectedElsewhere && <div className="voice-note">You are connected to another voice channel. Switching will disconnect you from it.</div>}

            {participants.length === 0 ? (
              <div className="voice-empty">
                <div className="voice-empty-art">
                  <span className="voice-wave w1" />
                  <span className="voice-wave w2" />
                  <span className="voice-wave w3" />
                  <Volume2 size={38} />
                </div>
                <h3>It&apos;s quiet in here</h3>
                <p>Join the call and invite others in {server?.name || 'this server'} to join too.</p>
              </div>
            ) : (
              <>
                <div className="voice-section-label">In this call — {participants.length}</div>
                <div className="voice-grid">
                  {participants.map((p) => {
                    const isSelf = p.userId === user.id;
                    const shownUser = isSelf ? { ...p.user, ...user, status: user.status } : p.user;
                    const st = isSelf ? getPresence(shownUser, presence, presenceReady) : getPresence(shownUser, presence, presenceReady);
                    const screenStream = isSelf ? localScreenStream : remoteScreens[p.socketId];
                    const cameraStream = isSelf ? localCameraStream : remoteCameras[p.socketId];
                    return (
                      <div
                        role="button"
                        tabIndex={0}
                        key={p.socketId || p.userId}
                        className={`voice-tile ${isSelf ? 'is-self' : ''} ${p.muted || p.deafened ? 'is-muted' : ''} ${screenStream || cameraStream ? 'has-screen' : ''}`}
                        onClick={() => onOpenProfile?.(p.userId)}
                        onKeyDown={(e) => {
                          if (e.target !== e.currentTarget) return;
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onOpenProfile?.(p.userId);
                          }
                        }}
                        title={`View ${shownUser.displayName}'s profile`}
                      >
                        {screenStream ? (
                          <VoiceTileScreen
                            stream={screenStream}
                            muted={isSelf}
                            label={`${shownUser.displayName}'s screen`}
                            tag={isSelf ? 'Your screen' : `${shownUser.displayName}'s screen`}
                          />
                        ) : cameraStream ? (
                          <VoiceTileScreen
                            stream={cameraStream}
                            mirror={isSelf}
                            muted={isSelf}
                            camera
                            label={`${shownUser.displayName}'s camera`}
                            tag={isSelf ? 'Your camera' : `${shownUser.displayName}'s camera`}
                          />
                        ) : (
                          <div className="voice-tile-avatar">
                            <span className="voice-tile-ring" />
                            <Avatar user={shownUser} size={76} showStatus presence={presence} presenceReady={presenceReady} />
                          </div>
                        )}
                        <div className="voice-tile-name">
                          {shownUser.displayName}
                          {isSelf && <span className="you-tag">you</span>}
                        </div>
                        <div className="voice-tile-status">
                          {p.deafened ? (
                            <>
                              <HeadphoneOff size={13} /> Deafened
                            </>
                          ) : p.muted ? (
                            <>
                              <MicOff size={13} /> Muted
                            </>
                          ) : (
                            <>
                              <span className="voice-live-dot" /> {STATUS_META[st]?.label || 'Connected'}
                            </>
                          )}
                        </div>
                        {!isSelf && (
                          <div
                            className="voice-tile-volume"
                            onClick={(e) => e.stopPropagation()}
                            onPointerDown={(e) => e.stopPropagation()}
                            onKeyDown={(e) => e.stopPropagation()}
                          >
                            <Volume2 size={13} />
                            <input
                              type="range"
                              min="0"
                              max="100"
                              step="5"
                              value={volumeFor(p)}
                              onChange={(e) => changeVolume(p, Number(e.target.value))}
                              aria-label={`Volume for ${shownUser.displayName}`}
                            />
                            <span>{volumeFor(p)}%</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
      {memberList}
    </div>
  );
}
