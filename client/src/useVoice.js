import { useEffect, useRef, useState } from 'react';
import { RTC_CONFIG } from './useCall.js';
import { playMuteSound, playDeafenSound } from './sound.js';
import { micConstraints, cameraConstraints, applyAudioOutput, attachAudioElement } from './devices.js';
import { getUserVolume, setUserVolume } from './volume.js';

/**
 * Voice channels (group voice). Every participant opens a peer connection to
 * every other participant (a small WebRTC mesh). New joiners send the offers.
 * Media is peer-to-peer; Socket.IO relays the signaling messages.
 */
export function useVoice(socket, { notify, sounds } = {}) {
  const [voice, setVoice] = useState(null); // { channelId, serverId, muted, deafened, selfSocketId }
  const [voiceStates, setVoiceStates] = useState({}); // channelId -> participants[]
  const [remoteScreens, setRemoteScreens] = useState({}); // socketId -> MediaStream
  const [localScreenStream, setLocalScreenStream] = useState(null);
  const [remoteCameras, setRemoteCameras] = useState({}); // socketId -> MediaStream
  const [localCameraStream, setLocalCameraStream] = useState(null);
  const voiceRef = useRef(null);
  const peersRef = useRef(new Map()); // socketId -> { pc, socketId, user, stream, pendingIce, remoteReady }
  const localStreamRef = useRef(null);
  const audioElsRef = useRef(new Map());
  const screenStreamRef = useRef(null);
  const cameraStreamRef = useRef(null);
  const remoteCameraRef = useRef(new Map()); // socketId -> MediaStream with the camera track
  const cameraPeersRef = useRef(new Set()); // socketIds that have their camera on
  const remoteVideoRef = useRef(new Map()); // socketId -> MediaStream with the screen track
  const remoteScreenAudioRef = useRef(new Map()); // socketId -> MediaStream with the shared sound
  const sharingPeersRef = useRef(new Set()); // socketIds that are sharing their screen
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const soundsRef = useRef(!!sounds);
  soundsRef.current = !!sounds;

  const setVoiceBoth = (value) => {
    voiceRef.current = value;
    setVoice(value);
  };

  function detachAudio(socketId) {
    const audio = audioElsRef.current.get(socketId);
    if (!audio) return;
    try {
      audio.pause();
      audio.srcObject = null;
      audio.remove?.();
    } catch {
      // Ignore.
    }
    audioElsRef.current.delete(socketId);
  }

  function attachAudio(socketId, stream) {
    let audio = audioElsRef.current.get(socketId);
    if (!audio) {
      audio = new Audio();
      audio.autoplay = true;
      attachAudioElement(audio);
      audioElsRef.current.set(socketId, audio);
    }
    audio.srcObject = stream;
    audio.muted = !!voiceRef.current?.deafened;
    const baseSocketId = socketId.includes(':') ? socketId.split(':')[0] : socketId;
    audio.volume = getUserVolume(peersRef.current.get(baseSocketId)?.user?.id);
    applyAudioOutput(audio);
    audio.play().catch(() => {
      // Autoplay can be blocked until the next click; the stream stays attached.
    });
  }

  function setPeerVolume(socketId, userId, value) {
    const volume = setUserVolume(userId, value);
    for (const [key, audio] of audioElsRef.current) {
      if (key === socketId || key === `${socketId}:screen`) audio.volume = volume;
    }
    return volume;
  }

  function closePeer(socketId) {
    const peer = peersRef.current.get(socketId);
    if (!peer) return;
    peersRef.current.delete(socketId);
    try {
      peer.pc.onicecandidate = null;
      peer.pc.ontrack = null;
      peer.pc.onconnectionstatechange = null;
      peer.pc.close();
    } catch {
      // Ignore.
    }
    detachAudio(socketId);
    detachAudio(`${socketId}:screen`);
    remoteVideoRef.current.delete(socketId);
    remoteScreenAudioRef.current.delete(socketId);
    remoteCameraRef.current.delete(socketId);
    cameraPeersRef.current.delete(socketId);
    sharingPeersRef.current.delete(socketId);
    setRemoteScreens((prev) => {
      if (!(socketId in prev)) return prev;
      const next = { ...prev };
      delete next[socketId];
      return next;
    });
    setRemoteCameras((prev) => {
      if (!(socketId in prev)) return prev;
      const next = { ...prev };
      delete next[socketId];
      return next;
    });
  }

  function closeAllPeers() {
    for (const socketId of [...peersRef.current.keys()]) closePeer(socketId);
    for (const audio of audioElsRef.current.values()) {
      try {
        audio.pause();
        audio.srcObject = null;
        audio.remove?.();
      } catch {
        // Ignore.
      }
    }
    audioElsRef.current.clear();
  }

  function cleanupVoice(emitLeave) {
    const current = voiceRef.current;
    if (current?.channelId && emitLeave && socket) socket.emit('voice:leave', { channelId: current.channelId });
    const screen = screenStreamRef.current;
    screenStreamRef.current = null;
    if (screen) {
      for (const track of screen.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore.
        }
      }
    }
    const camera = cameraStreamRef.current;
    cameraStreamRef.current = null;
    if (camera) {
      for (const track of camera.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore.
        }
      }
    }
    closeAllPeers();
    remoteVideoRef.current.clear();
    remoteScreenAudioRef.current.clear();
    remoteCameraRef.current.clear();
    cameraPeersRef.current.clear();
    sharingPeersRef.current.clear();
    setLocalScreenStream(null);
    setRemoteScreens({});
    setLocalCameraStream(null);
    setRemoteCameras({});
    const stream = localStreamRef.current;
    localStreamRef.current = null;
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore.
        }
      }
    }
    setVoiceBoth(null);
  }

  function sendVoiceSignal(channelId, toSocketId, data) {
    socket?.emit('voice:signal', { channelId, toSocketId, data });
  }

  function handlePeerTrack(peer, e) {
    const { socketId } = peer;
    if (e.track.kind === 'video' && e.transceiver && e.transceiver === peer.cameraTransceiver) {
      const cam = new MediaStream([e.track]);
      remoteCameraRef.current.set(socketId, cam);
      if (cameraPeersRef.current.has(socketId)) setRemoteCameras((prev) => ({ ...prev, [socketId]: cam }));
      return;
    }
    if (e.track.kind === 'video') {
      const screen = new MediaStream([e.track]);
      remoteVideoRef.current.set(socketId, screen);
      if (sharingPeersRef.current.has(socketId)) setRemoteScreens((prev) => ({ ...prev, [socketId]: screen }));
      return;
    }
    if (e.track.kind === 'audio' && e.transceiver && e.transceiver === peer.screenAudioTransceiver) {
      const audioStream = new MediaStream([e.track]);
      remoteScreenAudioRef.current.set(socketId, audioStream);
      if (sharingPeersRef.current.has(socketId)) attachAudio(`${socketId}:screen`, audioStream);
      return;
    }
    const incomingStream = e.streams?.[0] || new MediaStream([e.track]);
    peer.stream = incomingStream;
    attachAudio(socketId, incomingStream);
  }

  async function configureAnswererPeer(peer, stream) {
    // Same order as the caller: microphone sound, screen video, screen sound, camera video.
    const transceivers = peer.pc
      .getTransceivers()
      .filter((t) => t.mid !== null)
      .sort((a, b) => Number(a.mid) - Number(b.mid));
    const [micTr, screenTr, screenAudioTr, cameraTr] = transceivers;
    const useSender = async (tr, track) => {
      if (!tr) return null;
      tr.direction = 'sendrecv';
      if (track) await tr.sender.replaceTrack(track).catch(() => {});
      return tr.sender;
    };
    peer.videoSender = await useSender(screenTr, screenStreamRef.current?.getVideoTracks?.()[0]);
    peer.videoTransceiver = screenTr || null;
    peer.screenAudioSender = await useSender(screenAudioTr, screenStreamRef.current?.getAudioTracks?.()[0]);
    peer.screenAudioTransceiver = screenAudioTr || null;
    peer.cameraSender = await useSender(cameraTr, cameraStreamRef.current?.getVideoTracks?.()[0]);
    peer.cameraTransceiver = cameraTr || null;
    if (micTr && stream) {
      micTr.direction = 'sendrecv';
      try {
        micTr.sender.setStreams(stream);
      } catch {
        // The other side can still find the sound without a stream name.
      }
      const track = stream.getAudioTracks()[0];
      if (track) await micTr.sender.replaceTrack(track).catch(() => {});
    }
    const pending = peer.pendingTracks;
    peer.pendingTracks = [];
    peer.rolesReady = true;
    for (const e of pending) handlePeerTrack(peer, e);
  }

  function createPeer(socketId, user, { answerer = false } = {}) {
    const existing = peersRef.current.get(socketId);
    if (existing) return existing;
    const pc = new RTCPeerConnection(RTC_CONFIG);
    const peer = { pc, socketId, user, stream: null, pendingIce: [], pendingTracks: [], remoteReady: false, rolesReady: !answerer };
    peersRef.current.set(socketId, peer);
    if (!answerer) {
      const stream = localStreamRef.current;
      if (stream) {
        for (const track of stream.getAudioTracks()) pc.addTrack(track, stream);
      } else {
        try {
          pc.addTransceiver('audio', { direction: 'recvonly' });
        } catch {
          // Ignore.
        }
      }
      // Video transceiver for screen sharing. The track is swapped in and out as the screen share starts and stops.
      try {
        const videoTr = pc.addTransceiver('video', { direction: 'sendrecv' });
        peer.videoSender = videoTr.sender;
        peer.videoTransceiver = videoTr;
        const share = screenStreamRef.current;
        if (share) {
          const vtrack = share.getVideoTracks()[0];
          if (vtrack) videoTr.sender.replaceTrack(vtrack).catch(() => {});
        }
      } catch {
        // Ignore.
      }
      // A second audio transceiver carries the shared screen sound, separate from the microphone.
      try {
        const screenAudioTr = pc.addTransceiver('audio', { direction: 'sendrecv' });
        peer.screenAudioSender = screenAudioTr.sender;
        peer.screenAudioTransceiver = screenAudioTr;
        const share = screenStreamRef.current;
        const atrack = share?.getAudioTracks?.()[0];
        if (atrack) screenAudioTr.sender.replaceTrack(atrack).catch(() => {});
      } catch {
        // Ignore.
      }
      // A third video transceiver carries your camera, separate from screen sharing.
      try {
        const cameraTr = pc.addTransceiver('video', { direction: 'sendrecv' });
        peer.cameraSender = cameraTr.sender;
        peer.cameraTransceiver = cameraTr;
        const cam = cameraStreamRef.current;
        const ctrack = cam?.getVideoTracks?.()[0];
        if (ctrack) cameraTr.sender.replaceTrack(ctrack).catch(() => {});
      } catch {
        // Ignore.
      }
    }
    pc.onicecandidate = (e) => {
      const channelId = voiceRef.current?.channelId;
      if (!e.candidate || !channelId) return;
      const candidate = e.candidate.toJSON ? e.candidate.toJSON() : e.candidate;
      sendVoiceSignal(channelId, socketId, { type: 'candidate', candidate });
    };
    pc.ontrack = (e) => {
      if (!peer.rolesReady) {
        peer.pendingTracks.push({ track: e.track, transceiver: e.transceiver, streams: e.streams });
        return;
      }
      handlePeerTrack(peer, e);
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') {
        // The other side may have dropped; the voice:state event handles cleanup.
        closePeer(socketId);
      }
    };
    return peer;
  }

  async function flushIce(peer) {
    const queue = peer.pendingIce;
    peer.pendingIce = [];
    for (const candidate of queue) {
      try {
        await peer.pc.addIceCandidate(candidate);
      } catch {
        // Stale candidate; ignore.
      }
    }
  }

  async function handleSignal({ channelId, fromSocketId, fromUserId, data }) {
    const current = voiceRef.current;
    if (!current || current.channelId !== channelId || !data) return;
    if (data.type === 'camera') {
      if (data.on) {
        cameraPeersRef.current.add(fromSocketId);
        const cam = remoteCameraRef.current.get(fromSocketId);
        if (cam) setRemoteCameras((prev) => ({ ...prev, [fromSocketId]: cam }));
      } else {
        cameraPeersRef.current.delete(fromSocketId);
        setRemoteCameras((prev) => {
          if (!(fromSocketId in prev)) return prev;
          const next = { ...prev };
          delete next[fromSocketId];
          return next;
        });
      }
      return;
    }
    if (data.type === 'share') {
      if (data.sharing) {
        sharingPeersRef.current.add(fromSocketId);
        const screen = remoteVideoRef.current.get(fromSocketId);
        if (screen) setRemoteScreens((prev) => ({ ...prev, [fromSocketId]: screen }));
        const sharedAudio = remoteScreenAudioRef.current.get(fromSocketId);
        if (sharedAudio) attachAudio(`${fromSocketId}:screen`, sharedAudio);
      } else {
        sharingPeersRef.current.delete(fromSocketId);
        detachAudio(`${fromSocketId}:screen`);
        setRemoteScreens((prev) => {
          if (!(fromSocketId in prev)) return prev;
          const next = { ...prev };
          delete next[fromSocketId];
          return next;
        });
      }
      return;
    }
    if (data.type === 'offer') {
      let peer = peersRef.current.get(fromSocketId);
      if (peer) {
        closePeer(fromSocketId);
        peer = null;
      }
      peer = createPeer(fromSocketId, { id: fromUserId }, { answerer: true });
      try {
        await peer.pc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
        await configureAnswererPeer(peer, localStreamRef.current);
        peer.remoteReady = true;
        await flushIce(peer);
        const answer = await peer.pc.createAnswer();
        await peer.pc.setLocalDescription(answer);
        sendVoiceSignal(channelId, fromSocketId, { type: 'answer', sdp: answer.sdp });
        // Tell a new joiner about a screen share or camera that is already running.
        if (screenStreamRef.current) sendVoiceSignal(channelId, fromSocketId, { type: 'share', sharing: true });
        if (cameraStreamRef.current) sendVoiceSignal(channelId, fromSocketId, { type: 'camera', on: true });
      } catch (err) {
        console.warn('[rovlo] voice offer handling failed', err);
      }
    } else if (data.type === 'answer') {
      const peer = peersRef.current.get(fromSocketId);
      if (!peer || peer.pc.signalingState !== 'have-local-offer') return;
      try {
        await peer.pc.setRemoteDescription({ type: 'answer', sdp: data.sdp });
        peer.remoteReady = true;
        await flushIce(peer);
      } catch (err) {
        console.warn('[rovlo] voice answer handling failed', err);
      }
    } else if (data.type === 'candidate') {
      const peer = peersRef.current.get(fromSocketId);
      if (!peer || !data.candidate) return;
      if (peer.remoteReady && peer.pc.remoteDescription) await peer.pc.addIceCandidate(data.candidate).catch(() => {});
      else peer.pendingIce.push(data.candidate);
    }
  }

  async function joinVoice(channel, server) {
    if (!socket) {
      notifyRef.current?.('Still connecting to the server. Try again in a moment.', 'info');
      return false;
    }
    if (voiceRef.current) cleanupVoice(true);

    let stream = null;
    try {
      if (navigator.mediaDevices?.getUserMedia) {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: micConstraints(),
          video: false,
        });
      }
    } catch {
      notifyRef.current?.('Microphone is not available. You joined in listen-only mode.', 'info');
    }
    localStreamRef.current = stream;

    const res = await new Promise((resolve) => socket.emit('voice:join', { channelId: channel.id }, (ack) => resolve(ack || { ok: false, error: 'No response from the server.' })));
    if (!res.ok) {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
      notifyRef.current?.(res.error || 'Could not join the voice channel.', 'error');
      return false;
    }

    const next = { channelId: channel.id, serverId: server.id, muted: false, deafened: false, sharing: false, camera: false, selfSocketId: res.selfSocketId };
    setVoiceBoth(next);

    for (const p of res.participants || []) {
      const peer = createPeer(p.socketId, p.user);
      try {
        const offer = await peer.pc.createOffer({ offerToReceiveAudio: true });
        await peer.pc.setLocalDescription(offer);
        sendVoiceSignal(channel.id, p.socketId, { type: 'offer', sdp: offer.sdp });
      } catch (err) {
        console.warn('[rovlo] could not call voice peer', err);
      }
    }
    return true;
  }

  function leaveVoice() {
    cleanupVoice(true);
  }

  async function startScreenShare(withAudio = true) {
    const current = voiceRef.current;
    if (!current || screenStreamRef.current) return false;
    if (!navigator.mediaDevices?.getDisplayMedia || typeof MediaStream === 'undefined') {
      notifyRef.current?.('Screen sharing is not available on this device.', 'error');
      return false;
    }
    let stream;
    try {
      if (window.rovlo?.chooseScreen) {
        const chosen = await window.rovlo.chooseScreen();
        if (!chosen) return false;
      }
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30 }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: !!withAudio,
      });
    } catch (err) {
      if (err?.name !== 'NotAllowedError' && err?.name !== 'AbortError') {
        notifyRef.current?.('Could not share your screen.', 'error');
      }
      return false;
    }
    const track = stream.getVideoTracks()[0];
    if (!track || voiceRef.current?.channelId !== current.channelId) {
      for (const t of stream.getTracks()) {
        try {
          t.stop();
        } catch {
          // Ignore.
        }
      }
      return false;
    }
    const channelId = current.channelId;
    screenStreamRef.current = stream;
    setLocalScreenStream(stream);
    const audioTrack = stream.getAudioTracks()[0];
    for (const peer of peersRef.current.values()) {
      if (peer.videoSender) {
        try {
          await peer.videoSender.replaceTrack(track);
        } catch {
          // Ignore.
        }
      }
      if (peer.screenAudioSender && audioTrack) {
        try {
          await peer.screenAudioSender.replaceTrack(audioTrack);
        } catch {
          // Ignore.
        }
      }
      sendVoiceSignal(channelId, peer.socketId, { type: 'share', sharing: true });
    }
    const live = voiceRef.current;
    setVoiceBoth(live && live.channelId === channelId ? { ...live, sharing: true } : { ...current, sharing: true });
    track.addEventListener('ended', () => {
      if (screenStreamRef.current === stream) stopScreenShare(true);
    });
    return true;
  }

  function stopScreenShare(sendShareSignal = true) {
    const current = voiceRef.current;
    const stream = screenStreamRef.current;
    if (!stream) return;
    screenStreamRef.current = null;
    const channelId = current?.channelId;
    for (const peer of peersRef.current.values()) {
      if (peer.videoSender) {
        try {
          peer.videoSender.replaceTrack(null).catch(() => {});
        } catch {
          // Ignore.
        }
      }
      if (peer.screenAudioSender) {
        try {
          peer.screenAudioSender.replaceTrack(null).catch(() => {});
        } catch {
          // Ignore.
        }
      }
      if (sendShareSignal && channelId) sendVoiceSignal(channelId, peer.socketId, { type: 'share', sharing: false });
    }
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // Ignore.
      }
    }
    setLocalScreenStream(null);
    const live = voiceRef.current;
    if (live) setVoiceBoth({ ...live, sharing: false });
    else if (current) setVoiceBoth({ ...current, sharing: false });
  }

  async function startCamera() {
    const current = voiceRef.current;
    if (!current || cameraStreamRef.current) return false;
    if (!navigator.mediaDevices?.getUserMedia) {
      notifyRef.current?.('Camera is not available on this device.', 'error');
      return false;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: cameraConstraints() });
    } catch {
      notifyRef.current?.('Could not turn on your camera. Check the camera and permission, then try again.', 'error');
      return false;
    }
    const track = stream.getVideoTracks()[0];
    if (!track || voiceRef.current?.channelId !== current.channelId) {
      for (const t of stream.getTracks()) {
        try {
          t.stop();
        } catch {
          // Ignore.
        }
      }
      return false;
    }
    const channelId = current.channelId;
    cameraStreamRef.current = stream;
    setLocalCameraStream(stream);
    for (const peer of peersRef.current.values()) {
      if (peer.cameraSender) {
        try {
          await peer.cameraSender.replaceTrack(track);
        } catch {
          // Ignore.
        }
      }
      sendVoiceSignal(channelId, peer.socketId, { type: 'camera', on: true });
    }
    const live = voiceRef.current;
    setVoiceBoth(live && live.channelId === channelId ? { ...live, camera: true } : { ...current, camera: true });
    track.addEventListener('ended', () => {
      if (cameraStreamRef.current === stream) stopCamera(true);
    });
    return true;
  }

  function stopCamera(sendCameraSignal = true) {
    const current = voiceRef.current;
    const stream = cameraStreamRef.current;
    if (!stream) return;
    cameraStreamRef.current = null;
    const channelId = current?.channelId;
    for (const peer of peersRef.current.values()) {
      if (peer.cameraSender) {
        try {
          peer.cameraSender.replaceTrack(null).catch(() => {});
        } catch {
          // Ignore.
        }
      }
      if (sendCameraSignal && channelId) sendVoiceSignal(channelId, peer.socketId, { type: 'camera', on: false });
    }
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // Ignore.
      }
    }
    setLocalCameraStream(null);
    const live = voiceRef.current;
    if (live) setVoiceBoth({ ...live, camera: false });
    else if (current) setVoiceBoth({ ...current, camera: false });
  }

  function toggleMute() {
    const cur = voiceRef.current;
    if (!cur) return;
    const muted = !cur.muted;
    const next = { ...cur, muted };
    setVoiceBoth(next);
    const stream = localStreamRef.current;
    if (stream) for (const track of stream.getAudioTracks()) track.enabled = !(next.muted || next.deafened);
    socket?.emit('voice:state:update', { muted: next.muted, deafened: next.deafened });
    if (soundsRef.current) playMuteSound(muted);
  }

  function toggleDeafen() {
    const cur = voiceRef.current;
    if (!cur) return;
    const deafened = !cur.deafened;
    const next = { ...cur, deafened };
    setVoiceBoth(next);
    const stream = localStreamRef.current;
    if (stream) for (const track of stream.getAudioTracks()) track.enabled = !(next.muted || next.deafened);
    for (const audio of audioElsRef.current.values()) audio.muted = deafened;
    socket?.emit('voice:state:update', { muted: next.muted, deafened: next.deafened });
    if (soundsRef.current) playDeafenSound(deafened);
  }

  useEffect(() => {
    if (!socket) return;

    const onState = ({ channelId, participants }) => {
      const list = participants || [];
      setVoiceStates((prev) => ({ ...prev, [channelId]: list }));
      const cur = voiceRef.current;
      if (cur && cur.channelId === channelId) {
        const alive = new Set(list.map((p) => p.socketId));
        for (const sid of [...remoteVideoRef.current.keys()]) {
          if (!alive.has(sid)) remoteVideoRef.current.delete(sid);
        }
        for (const sid of [...remoteCameraRef.current.keys()]) {
          if (!alive.has(sid)) {
            remoteCameraRef.current.delete(sid);
            cameraPeersRef.current.delete(sid);
          }
        }
        for (const sid of [...cameraPeersRef.current]) {
          if (!alive.has(sid)) cameraPeersRef.current.delete(sid);
        }
        for (const sid of [...remoteScreenAudioRef.current.keys()]) {
          if (!alive.has(sid)) {
            remoteScreenAudioRef.current.delete(sid);
            detachAudio(`${sid}:screen`);
          }
        }
        for (const sid of [...sharingPeersRef.current]) {
          if (!alive.has(sid)) sharingPeersRef.current.delete(sid);
        }
        setRemoteScreens((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const sid of Object.keys(next)) {
            if (!alive.has(sid)) {
              delete next[sid];
              changed = true;
            }
          }
          return changed ? next : prev;
        });
        setRemoteCameras((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const sid of Object.keys(next)) {
            if (!alive.has(sid)) {
              delete next[sid];
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }
      if (cur && cur.channelId === channelId && !list.some((p) => p.socketId === cur.selfSocketId)) {
        cleanupVoice(false);
      }
    };
    const onClosed = ({ channelId }) => {
      if (voiceRef.current?.channelId === channelId) cleanupVoice(false);
    };
    const onKicked = ({ channelId }) => {
      if (voiceRef.current?.channelId === channelId) {
        cleanupVoice(false);
        notifyRef.current?.('You joined this voice channel from another window.', 'info');
      }
    };
    const onSignal = (payload) => {
      handleSignal(payload);
    };
    const onDisconnect = () => {
      if (voiceRef.current) cleanupVoice(false);
    };

    socket.on('voice:state', onState);
    socket.on('voice:closed', onClosed);
    socket.on('voice:kicked', onKicked);
    socket.on('voice:signal', onSignal);
    socket.on('disconnect', onDisconnect);
    return () => {
      socket.off('voice:state', onState);
      socket.off('voice:closed', onClosed);
      socket.off('voice:kicked', onKicked);
      socket.off('voice:signal', onSignal);
      socket.off('disconnect', onDisconnect);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket]);

  useEffect(
    () => () => {
      cleanupVoice(false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  return {
    voice,
    voiceStates,
    remoteScreens,
    localScreenStream,
    remoteCameras,
    localCameraStream,
    joinVoice,
    leaveVoice,
    toggleMute,
    toggleDeafen,
    startScreenShare,
    stopScreenShare,
    startCamera,
    stopCamera,
    setPeerVolume,
  };
}
