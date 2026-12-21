import { useEffect, useRef, useState } from 'react';
import { RTC_CONFIG } from './useCall.js';
import { playCallConnectSound, playLeaveSound, playMuteSound, playDeafenSound } from './sound.js';
import { micConstraints, cameraConstraints, applyAudioOutput, attachAudioElement } from './devices.js';
import { getUserVolume, setUserVolume } from './volume.js';

function randomCallId() {
  try {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  } catch {
    // Fallback below.
  }
  return `gcall-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Group chat voice calls. Every participant opens a peer connection to every
 * other participant (a small WebRTC mesh). New joiners send the offers.
 */
export function useGroupCall(socket, { notify, sounds, user } = {}) {
  const [call, setCall] = useState(null); // { callId, dmId, chatName, role, state, muted, deafened, startedAt }
  const [incoming, setIncoming] = useState(null); // { callId, dmId, chatName, fromUser }
  const [participants, setParticipants] = useState([]); // [{ socketId, userId, user }]
  const [streamTick, setStreamTick] = useState(0);
  const [remoteScreens, setRemoteScreens] = useState({}); // socketId -> MediaStream
  const [localScreenStream, setLocalScreenStream] = useState(null);
  const [remoteCameras, setRemoteCameras] = useState({}); // socketId -> MediaStream
  const [localCameraStream, setLocalCameraStream] = useState(null);

  const callRef = useRef(null);
  const incomingRef = useRef(null);
  const participantsRef = useRef([]);
  const peersRef = useRef(new Map()); // socketId -> { pc, socketId, user, pendingIce, remoteReady }
  const localStreamRef = useRef(null);
  const audioElsRef = useRef(new Map());
  const screenStreamRef = useRef(null);
  const cameraStreamRef = useRef(null);
  const remoteCameraRef = useRef(new Map()); // socketId -> MediaStream with the camera track
  const cameraPeersRef = useRef(new Set()); // socketIds that have their camera on
  const remoteVideoRef = useRef(new Map()); // socketId -> MediaStream with the screen track
  const remoteScreenAudioRef = useRef(new Map()); // socketId -> MediaStream with the shared sound
  const sharingPeersRef = useRef(new Set()); // socketIds that are sharing their screen
  const userRef = useRef(user);
  userRef.current = user;
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const soundsRef = useRef(!!sounds);
  soundsRef.current = !!sounds;

  const setCallBoth = (value) => {
    callRef.current = value;
    setCall(value);
  };
  const setIncomingBoth = (value) => {
    incomingRef.current = value;
    setIncoming(value);
  };
  const setParticipantsBoth = (value) => {
    participantsRef.current = value;
    setParticipants(value);
  };
  const updateCall = (patch) => {
    const cur = callRef.current;
    if (!cur) return;
    const next = { ...cur, ...patch };
    callRef.current = next;
    setCall(next);
  };

  function applyTracks() {
    const cur = callRef.current;
    const stream = localStreamRef.current;
    if (!cur || !stream) return;
    const enabled = !(cur.muted || cur.deafened);
    for (const track of stream.getAudioTracks()) track.enabled = enabled;
  }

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
    audio.muted = !!callRef.current?.deafened;
    const baseSocketId = socketId.includes(':') ? socketId.split(':')[0] : socketId;
    audio.volume = getUserVolume(peersRef.current.get(baseSocketId)?.user?.id);
    applyAudioOutput(audio);
    audio.play().catch(() => {});
    setStreamTick((n) => n + 1);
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

  function cleanupCall() {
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
    setParticipantsBoth([]);
    setCallBoth(null);
  }

  async function getMic() {
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('No microphone API');
      return await navigator.mediaDevices.getUserMedia({
        audio: micConstraints(),
        video: false,
      });
    } catch {
      notifyRef.current?.('Microphone is not available. You can still listen to the call.', 'info');
      return null;
    }
  }

  function sendSignal(toSocketId, data) {
    const cur = callRef.current;
    if (!cur || !socket) return;
    socket.emit('groupcall:signal', { callId: cur.callId, toSocketId, data });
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
    const streamIn = e.streams?.[0] || new MediaStream([e.track]);
    attachAudio(socketId, streamIn);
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

  function createPeer(socketId, peerUser, { answerer = false } = {}) {
    const existing = peersRef.current.get(socketId);
    if (existing) return existing;
    const audio = new RTCPeerConnection(RTC_CONFIG);
    const peer = { pc: audio, socketId, user: peerUser, pendingIce: [], pendingTracks: [], remoteReady: false, rolesReady: !answerer };
    peersRef.current.set(socketId, peer);
    if (!answerer) {
      const stream = localStreamRef.current;
      if (stream) {
        for (const track of stream.getAudioTracks()) audio.addTrack(track, stream);
      } else {
        try {
          audio.addTransceiver('audio', { direction: 'recvonly' });
        } catch {
          // Ignore.
        }
      }
      // Video transceiver for screen sharing. The track is swapped in and out as the screen share starts and stops.
      try {
        const videoTr = audio.addTransceiver('video', { direction: 'sendrecv' });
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
        const screenAudioTr = audio.addTransceiver('audio', { direction: 'sendrecv' });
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
        const cameraTr = audio.addTransceiver('video', { direction: 'sendrecv' });
        peer.cameraSender = cameraTr.sender;
        peer.cameraTransceiver = cameraTr;
        const cam = cameraStreamRef.current;
        const ctrack = cam?.getVideoTracks?.()[0];
        if (ctrack) cameraTr.sender.replaceTrack(ctrack).catch(() => {});
      } catch {
        // Ignore.
      }
    }
    audio.onicecandidate = (e) => {
      if (!e.candidate) return;
      const candidate = e.candidate.toJSON ? e.candidate.toJSON() : e.candidate;
      sendSignal(socketId, { type: 'candidate', candidate });
    };
    audio.ontrack = (e) => {
      if (!peer.rolesReady) {
        peer.pendingTracks.push({ track: e.track, transceiver: e.transceiver, streams: e.streams });
        return;
      }
      handlePeerTrack(peer, e);
    };
    audio.onconnectionstatechange = () => {
      if (peersRef.current.get(socketId)?.pc !== audio) return;
      const cur = callRef.current;
      if (!cur) return;
      if (audio.connectionState === 'connected') {
        if (cur.state !== 'connected') {
          updateCall({ state: 'connected', startedAt: cur.startedAt || Date.now() });
          if (soundsRef.current) playCallConnectSound();
        }
      } else if (audio.connectionState === 'failed') {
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

  async function handleSignal({ callId, fromSocketId, fromUserId, data }) {
    const cur = callRef.current;
    if (!cur || cur.callId !== callId || !data) return;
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
      if (peersRef.current.has(fromSocketId)) closePeer(fromSocketId);
      const known = participantsRef.current.find((p) => p.socketId === fromSocketId);
      const peer = createPeer(fromSocketId, known?.user || { id: fromUserId, displayName: 'Member' }, { answerer: true });
      try {
        await peer.pc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
        await configureAnswererPeer(peer, localStreamRef.current);
        peer.remoteReady = true;
        await flushIce(peer);
        const answer = await peer.pc.createAnswer();
        await peer.pc.setLocalDescription(answer);
        sendSignal(fromSocketId, { type: 'answer', sdp: answer.sdp });
        // Tell a new joiner about a screen share or camera that is already running.
        if (screenStreamRef.current) sendSignal(fromSocketId, { type: 'share', sharing: true });
        if (cameraStreamRef.current) sendSignal(fromSocketId, { type: 'camera', on: true });
      } catch (err) {
        console.warn('[halune] group call offer failed', err);
      }
    } else if (data.type === 'answer') {
      const peer = peersRef.current.get(fromSocketId);
      if (!peer || peer.pc.signalingState !== 'have-local-offer') return;
      try {
        await peer.pc.setRemoteDescription({ type: 'answer', sdp: data.sdp });
        peer.remoteReady = true;
        await flushIce(peer);
      } catch (err) {
        console.warn('[halune] group call answer failed', err);
      }
    } else if (data.type === 'candidate') {
      const peer = peersRef.current.get(fromSocketId);
      if (!peer || !data.candidate) return;
      if (peer.remoteReady && peer.pc.remoteDescription) await peer.pc.addIceCandidate(data.candidate).catch(() => {});
      else peer.pendingIce.push(data.candidate);
    }
  }

  async function startGroupCall(chat) {
    if (!socket) {
      notifyRef.current?.('Still connecting to the server. Try again in a moment.', 'info');
      return false;
    }
    if (callRef.current) {
      notifyRef.current?.('You are already in a call.', 'info');
      return false;
    }
    if (incomingRef.current) return false;
    const self = userRef.current;
    const callId = randomCallId();
    const cur = { callId, dmId: chat.id, chatName: chat.name || 'Group chat', role: 'caller', state: 'ringing', muted: false, deafened: false, sharing: false, camera: false, startedAt: null };
    setCallBoth(cur);
    setParticipantsBoth(self ? [{ socketId: '', userId: self.id, user: self }] : []);
    // Get the microphone before anyone can join, so the first offer includes our audio.
    localStreamRef.current = await getMic();
    if (callRef.current?.callId !== callId) {
      const stream = localStreamRef.current;
      if (stream) stream.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
      return false;
    }
    applyTracks();
    const ack = await new Promise((resolve) =>
      socket.emit('groupcall:start', { dmId: chat.id, callId }, (res) => resolve(res || { ok: false, error: 'No response from the server.' })),
    );
    if (!ack.ok) {
      if (callRef.current?.callId === callId) cleanupCall();
      notifyRef.current?.(ack.error || 'Could not start the group call.', 'error');
      return false;
    }
    if (callRef.current?.callId !== callId) return false;
    updateCall({ selfSocketId: ack.selfSocketId });
    setParticipantsBoth([{ socketId: ack.selfSocketId, userId: self?.id, user: self }]);
    return true;
  }

  async function acceptGroupCall() {
    const inc = incomingRef.current;
    if (!inc || !socket) return;
    setIncomingBoth(null);
    const callId = inc.callId;
    const ack = await new Promise((resolve) =>
      socket.emit('groupcall:join', { callId }, (res) => resolve(res || { ok: false, error: 'No response from the server.' })),
    );
    if (!ack.ok) {
      notifyRef.current?.(ack.error || 'This call is no longer available.', 'error');
      return;
    }
    const self = userRef.current;
    const cur = { callId, dmId: inc.dmId, chatName: inc.chatName || 'Group chat', role: 'callee', state: 'connecting', muted: false, deafened: false, sharing: false, camera: false, startedAt: null, selfSocketId: ack.selfSocketId };
    setCallBoth(cur);
    const list = [...(ack.participants || []), { socketId: ack.selfSocketId, userId: self?.id, user: self }];
    setParticipantsBoth(list);
    localStreamRef.current = await getMic();
    if (callRef.current?.callId !== callId) {
      const stream = localStreamRef.current;
      if (stream) stream.getTracks().forEach((t) => t.stop());
      return;
    }
    applyTracks();
    // Send offers to everyone who was already in the call.
    for (const p of ack.participants || []) {
      const peer = createPeer(p.socketId, p.user);
      try {
        const offer = await peer.pc.createOffer({ offerToReceiveAudio: true });
        await peer.pc.setLocalDescription(offer);
        sendSignal(p.socketId, { type: 'offer', sdp: offer.sdp });
      } catch (err) {
        console.warn('[halune] could not call group peer', err);
      }
    }
  }

  function declineGroupCall() {
    const inc = incomingRef.current;
    if (!inc) return;
    setIncomingBoth(null);
    socket?.emit('groupcall:decline', { callId: inc.callId });
  }

  function hangup() {
    const cur = callRef.current;
    if (!cur) {
      declineGroupCall();
      return;
    }
    socket?.emit('groupcall:leave', { callId: cur.callId });
    cleanupCall();
    if (soundsRef.current) playLeaveSound();
  }

  async function startScreenShare(withAudio = true) {
    const cur = callRef.current;
    if (!cur || screenStreamRef.current) return false;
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
    if (!track || callRef.current?.callId !== cur.callId) {
      for (const t of stream.getTracks()) {
        try {
          t.stop();
        } catch {
          // Ignore.
        }
      }
      return false;
    }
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
      sendSignal(peer.socketId, { type: 'share', sharing: true });
    }
    updateCall({ sharing: true });
    track.addEventListener('ended', () => {
      if (screenStreamRef.current === stream) stopScreenShare(true);
    });
    return true;
  }

  function stopScreenShare(sendShareSignal = true) {
    const cur = callRef.current;
    const stream = screenStreamRef.current;
    if (!stream) return;
    screenStreamRef.current = null;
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
      if (sendShareSignal) sendSignal(peer.socketId, { type: 'share', sharing: false });
    }
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // Ignore.
      }
    }
    setLocalScreenStream(null);
    if (cur) updateCall({ sharing: false });
  }

  async function startCamera() {
    const cur = callRef.current;
    if (!cur || cameraStreamRef.current) return false;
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
    if (!track || callRef.current?.callId !== cur.callId) {
      for (const t of stream.getTracks()) {
        try {
          t.stop();
        } catch {
          // Ignore.
        }
      }
      return false;
    }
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
      sendSignal(peer.socketId, { type: 'camera', on: true });
    }
    updateCall({ camera: true });
    track.addEventListener('ended', () => {
      if (cameraStreamRef.current === stream) stopCamera(true);
    });
    return true;
  }

  function stopCamera(sendCameraSignal = true) {
    const cur = callRef.current;
    const stream = cameraStreamRef.current;
    if (!stream) return;
    cameraStreamRef.current = null;
    for (const peer of peersRef.current.values()) {
      if (peer.cameraSender) {
        try {
          peer.cameraSender.replaceTrack(null).catch(() => {});
        } catch {
          // Ignore.
        }
      }
      if (sendCameraSignal) sendSignal(peer.socketId, { type: 'camera', on: false });
    }
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // Ignore.
      }
    }
    setLocalCameraStream(null);
    if (cur) updateCall({ camera: false });
  }

  function toggleMute() {
    const cur = callRef.current;
    if (!cur) return;
    const muted = !cur.muted;
    updateCall({ muted });
    applyTracks();
    if (soundsRef.current) playMuteSound(muted);
  }

  function toggleDeafen() {
    const cur = callRef.current;
    if (!cur) return;
    const deafened = !cur.deafened;
    updateCall({ deafened });
    applyTracks();
    for (const audio of audioElsRef.current.values()) audio.muted = deafened;
    if (soundsRef.current) playDeafenSound(deafened);
  }

  useEffect(() => {
    if (!socket) return undefined;

    const onIncoming = (payload) => {
      if (callRef.current || incomingRef.current) {
        socket.emit('groupcall:decline', { callId: payload.callId });
        return;
      }
      setIncomingBoth(payload);
    };

    const onJoined = ({ callId, participant }) => {
      const cur = callRef.current;
      if (!cur || cur.callId !== callId) return;
      const list = participantsRef.current;
      if (!list.some((p) => p.socketId === participant.socketId)) {
        setParticipantsBoth([...list, participant]);
      }
      if (cur.state === 'ringing') updateCall({ state: 'connecting' });
    };

    const onLeft = ({ callId, socketId }) => {
      const cur = callRef.current;
      if (!cur || cur.callId !== callId) return;
      closePeer(socketId);
      const next = participantsRef.current.filter((p) => p.socketId !== socketId);
      setParticipantsBoth(next);
      const others = next.filter((p) => p.socketId && p.socketId !== cur.selfSocketId && p.userId !== userRef.current?.id);
      if (others.length === 0) {
        cleanupCall();
        notifyRef.current?.('Everyone left the group call.', 'info');
      }
    };

    const onDeclined = ({ callId, user: who }) => {
      const cur = callRef.current;
      if (!cur || cur.callId !== callId || !who) return;
      notifyRef.current?.(`${who.displayName || who.username} declined the call.`, 'info');
    };

    const onEnded = ({ callId, reason }) => {
      const inc = incomingRef.current;
      if (inc && inc.callId === callId) {
        setIncomingBoth(null);
        return;
      }
      const cur = callRef.current;
      if (!cur || cur.callId !== callId) return;
      notifyRef.current?.(reason === 'disconnected' ? 'The group call ended.' : 'The group call ended.', 'info');
      cleanupCall();
    };

    const onKicked = ({ callId }) => {
      const cur = callRef.current;
      if (!cur || cur.callId !== callId) return;
      cleanupCall();
      notifyRef.current?.('You joined this call from another window.', 'info');
    };

    const onSignal = (payload) => {
      handleSignal(payload).catch(() => {});
    };

    const onDisconnect = () => {
      if (callRef.current) cleanupCall();
      if (incomingRef.current) setIncomingBoth(null);
    };

    socket.on('groupcall:incoming', onIncoming);
    socket.on('groupcall:joined', onJoined);
    socket.on('groupcall:left', onLeft);
    socket.on('groupcall:declined', onDeclined);
    socket.on('groupcall:ended', onEnded);
    socket.on('groupcall:kicked', onKicked);
    socket.on('groupcall:signal', onSignal);
    socket.on('disconnect', onDisconnect);
    return () => {
      socket.off('groupcall:incoming', onIncoming);
      socket.off('groupcall:joined', onJoined);
      socket.off('groupcall:left', onLeft);
      socket.off('groupcall:declined', onDeclined);
      socket.off('groupcall:ended', onEnded);
      socket.off('groupcall:kicked', onKicked);
      socket.off('groupcall:signal', onSignal);
      socket.off('disconnect', onDisconnect);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket]);

  useEffect(
    () => () => {
      cleanupCall();
      setIncomingBoth(null);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  return {
    call,
    incoming,
    participants,
    streamTick,
    remoteScreens,
    localScreenStream,
    remoteCameras,
    localCameraStream,
    busy: !!(call || incoming),
    startGroupCall,
    acceptGroupCall,
    declineGroupCall,
    hangup,
    toggleMute,
    toggleDeafen,
    startScreenShare,
    stopScreenShare,
    startCamera,
    stopCamera,
    setPeerVolume,
  };
}
