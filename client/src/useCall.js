import { useEffect, useRef, useState } from 'react';
import { playCallConnectSound, playLeaveSound, playMuteSound, playDeafenSound } from './sound.js';
import { micConstraints, cameraConstraints, applyAudioOutput, attachAudioElement } from './devices.js';
import { getUserVolume, setUserVolume } from './volume.js';

export const RTC_CONFIG = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

function randomCallId() {
  try {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  } catch {
    // Fallback below.
  }
  return `call-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Private 1:1 voice calls. WebRTC media goes peer-to-peer; Socket.IO only relays
 * the offer, answer and ICE candidates (plus ring/accept/end events).
 */
export function useCall(socket, { notify, sounds } = {}) {
  const [call, setCall] = useState(null);
  const [incoming, setIncoming] = useState(null);
  const [remoteStream, setRemoteStream] = useState(null);
  const [remoteScreenStream, setRemoteScreenStream] = useState(null);
  const [localScreenStream, setLocalScreenStream] = useState(null);
  const [remoteCameraStream, setRemoteCameraStream] = useState(null);
  const [localCameraStream, setLocalCameraStream] = useState(null);

  const callRef = useRef(null);
  const incomingRef = useRef(null);
  const pcRef = useRef(null);
  const localStreamRef = useRef(null);
  const pendingSignalsRef = useRef([]);
  const pendingIceRef = useRef([]);
  const peerReadyRef = useRef(false);
  const screenStreamRef = useRef(null);
  const cameraStreamRef = useRef(null);
  const remoteCameraRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const remoteScreenAudioRef = useRef(null); // MediaStream with the peer's shared audio
  const screenAudioElRef = useRef(null);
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

  function stopRemoteScreenAudio() {
    const el = screenAudioElRef.current;
    if (!el) return;
    try {
      el.pause();
    } catch {
      // Ignore.
    }
  }

  function playRemoteScreenAudio(stream) {
    if (!stream) return;
    let el = screenAudioElRef.current;
    if (!el) {
      el = new Audio();
      el.autoplay = true;
      screenAudioElRef.current = el;
      attachAudioElement(el);
      applyAudioOutput(el);
    }
    if (el.srcObject !== stream) el.srcObject = stream;
    el.muted = !!callRef.current?.deafened;
    el.volume = getUserVolume(callRef.current?.peer?.id);
    el.play().catch(() => {});
  }

  function closePeer() {
    const pc = pcRef.current;
    pcRef.current = null;
    peerReadyRef.current = false;
    pendingIceRef.current = [];
    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      try {
        pc.close();
      } catch {
        // Already closed.
      }
    }
  }

  function cleanupCall() {
    closePeer();
    pendingSignalsRef.current = [];
    const screen = screenStreamRef.current;
    screenStreamRef.current = null;
    const camera = cameraStreamRef.current;
    cameraStreamRef.current = null;
    remoteCameraRef.current = null;
    remoteVideoRef.current = null;
    stopRemoteScreenAudio();
    const screenAudioEl = screenAudioElRef.current;
    screenAudioElRef.current = null;
    remoteScreenAudioRef.current = null;
    if (screenAudioEl) {
      try {
        screenAudioEl.pause();
        screenAudioEl.srcObject = null;
        screenAudioEl.remove?.();
      } catch {
        // Ignore.
      }
    }
    if (screen) {
      for (const track of screen.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore.
        }
      }
    }
    if (camera) {
      for (const track of camera.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore.
        }
      }
    }
    setLocalScreenStream(null);
    setRemoteScreenStream(null);
    setLocalCameraStream(null);
    setRemoteCameraStream(null);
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
    setRemoteStream(null);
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
      notifyRef.current?.('Microphone is not available. The call will be listen-only.', 'info');
      return null;
    }
  }

  function emitCallSignal(callId, toUserId, data) {
    socket?.emit('call:signal', { callId, toUserId, data });
  }

  async function flushIce(pc) {
    const queue = pendingIceRef.current;
    pendingIceRef.current = [];
    for (const candidate of queue) {
      try {
        await pc.addIceCandidate(candidate);
      } catch {
        // A stale candidate can be ignored.
      }
    }
  }

  function handleTrack(pc, e) {
    if (e.track.kind === 'video' && e.transceiver && e.transceiver === pc._cameraTransceiver) {
      const cam = new MediaStream([e.track]);
      remoteCameraRef.current = cam;
      if (callRef.current?.peerCamera) setRemoteCameraStream(cam);
      return;
    }
    if (e.track.kind === 'video') {
      const screen = new MediaStream([e.track]);
      remoteVideoRef.current = screen;
      if (callRef.current?.peerSharing) setRemoteScreenStream(screen);
      return;
    }
    if (e.track.kind === 'audio' && e.transceiver && e.transceiver === pc._screenAudioTransceiver) {
      const audioStream = new MediaStream([e.track]);
      remoteScreenAudioRef.current = audioStream;
      if (callRef.current?.peerSharing) playRemoteScreenAudio(audioStream);
      return;
    }
    const streamIn = e.streams?.[0] || new MediaStream([e.track]);
    setRemoteStream(streamIn);
  }

  async function configureAnswererPeer(pc, stream) {
    // The caller makes its transceivers in a fixed order: microphone sound, screen video,
    // screen sound, camera video. The browser builds the same lines on this side when
    // the offer arrives. Turn them around, so this side can send on them too.
    const transceivers = pc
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
    pc._videoSender = await useSender(screenTr, screenStreamRef.current?.getVideoTracks?.()[0]);
    pc._screenAudioSender = await useSender(screenAudioTr, screenStreamRef.current?.getAudioTracks?.()[0]);
    pc._screenAudioTransceiver = screenAudioTr || null;
    pc._cameraSender = await useSender(cameraTr, cameraStreamRef.current?.getVideoTracks?.()[0]);
    pc._cameraTransceiver = cameraTr || null;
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
    const pending = pc._pendingTracks;
    pc._pendingTracks = [];
    pc._rolesReady = true;
    for (const e of pending) handleTrack(pc, e);
  }

  function createPeer(callId, peerId, { answerer = false } = {}) {
    closePeer();
    const pc = new RTCPeerConnection(RTC_CONFIG);
    pcRef.current = pc;
    pc._pendingTracks = [];
    pc._rolesReady = !answerer;
    if (!answerer) {
      const stream = localStreamRef.current;
      if (stream) {
        for (const track of stream.getAudioTracks()) pc.addTrack(track, stream);
      } else {
        try {
          pc.addTransceiver('audio', { direction: 'recvonly' });
        } catch {
          // Older implementations.
        }
      }
      // A video transceiver is added up front, so screen sharing can start or stop
      // at any time by swapping its track, without a new offer/answer round.
      try {
        const videoTr = pc.addTransceiver('video', { direction: 'sendrecv' });
        pc._videoSender = videoTr.sender;
        const share = screenStreamRef.current;
        if (share) {
          const vtrack = share.getVideoTracks()[0];
          if (vtrack) videoTr.sender.replaceTrack(vtrack).catch(() => {});
        }
      } catch {
        // Older implementations.
      }
      // A second audio transceiver carries the shared screen sound, separate from the microphone.
      try {
        const screenAudioTr = pc.addTransceiver('audio', { direction: 'sendrecv' });
        pc._screenAudioSender = screenAudioTr.sender;
        pc._screenAudioTransceiver = screenAudioTr;
        const share = screenStreamRef.current;
        const atrack = share?.getAudioTracks?.()[0];
        if (atrack) screenAudioTr.sender.replaceTrack(atrack).catch(() => {});
      } catch {
        // Older implementations.
      }
      // A third video transceiver carries your camera, separate from screen sharing.
      try {
        const cameraTr = pc.addTransceiver('video', { direction: 'sendrecv' });
        pc._cameraSender = cameraTr.sender;
        pc._cameraTransceiver = cameraTr;
        const cam = cameraStreamRef.current;
        const ctrack = cam?.getVideoTracks?.()[0];
        if (ctrack) cameraTr.sender.replaceTrack(ctrack).catch(() => {});
      } catch {
        // Older implementations.
      }
    }
    pc.onicecandidate = (e) => {
      if (e.candidate) {
        const candidate = e.candidate.toJSON ? e.candidate.toJSON() : e.candidate;
        emitCallSignal(callId, peerId, { type: 'candidate', candidate });
      }
    };
    pc.ontrack = (e) => {
      if (!pc._rolesReady) {
        pc._pendingTracks.push({ track: e.track, transceiver: e.transceiver, streams: e.streams });
        return;
      }
      handleTrack(pc, e);
    };
    pc.onconnectionstatechange = () => {
      if (pcRef.current !== pc) return;
      const cur = callRef.current;
      if (!cur) return;
      if (pc.connectionState === 'connected') {
        if (cur.state !== 'connected') {
          updateCall({ state: 'connected', startedAt: cur.startedAt || Date.now() });
          playCallConnectSound();
        }
      } else if (pc.connectionState === 'failed') {
        notifyRef.current?.('The call connection failed. Check your network and try again.', 'error');
        if (callRef.current) {
          socket?.emit('call:end', { callId: cur.callId, toUserId: cur.peer.id });
          cleanupCall();
        }
      }
    };
    return pc;
  }

  async function processSignal(data) {
    const pc = pcRef.current;
    const cur = callRef.current;
    if (!pc || !cur) {
      pendingSignalsRef.current.push(data);
      return;
    }
    try {
      if (data.type === 'camera') {
        const on = !!data.on;
        updateCall({ peerCamera: on });
        if (on) {
          if (remoteCameraRef.current) setRemoteCameraStream(remoteCameraRef.current);
        } else {
          setRemoteCameraStream(null);
        }
        return;
      }
      if (data.type === 'share') {
        const sharing = !!data.sharing;
        updateCall({ peerSharing: sharing });
        if (sharing) {
          if (remoteVideoRef.current) setRemoteScreenStream(remoteVideoRef.current);
          if (remoteScreenAudioRef.current) playRemoteScreenAudio(remoteScreenAudioRef.current);
        } else {
          setRemoteScreenStream(null);
          stopRemoteScreenAudio();
        }
        return;
      }
      if (data.type === 'offer') {
        await pc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
        if (!pc._rolesReady) await configureAnswererPeer(pc, localStreamRef.current);
        await flushIce(pc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        emitCallSignal(cur.callId, cur.peer.id, { type: 'answer', sdp: answer.sdp });
      } else if (data.type === 'answer') {
        if (pc.signalingState === 'have-local-offer') {
          await pc.setRemoteDescription({ type: 'answer', sdp: data.sdp });
          await flushIce(pc);
        }
      } else if (data.type === 'candidate') {
        if (!data.candidate) return;
        if (pc.remoteDescription) await pc.addIceCandidate(data.candidate).catch(() => {});
        else pendingIceRef.current.push(data.candidate);
      }
    } catch (err) {
      console.warn('[rovlo] call signal failed', err);
    }
  }

  async function preparePeer(cur, { answerer = false } = {}) {
    const stream = await getMic();
    if (!callRef.current || callRef.current.callId !== cur.callId) {
      // The call ended while waiting for microphone permission.
      if (stream) stream.getTracks().forEach((t) => t.stop());
      return null;
    }
    localStreamRef.current = stream;
    const pc = createPeer(cur.callId, cur.peer.id, { answerer });
    applyTracks();
    peerReadyRef.current = true;
    const queued = pendingSignalsRef.current;
    pendingSignalsRef.current = [];
    for (const data of queued) await processSignal(data);
    return pc;
  }

  async function startCall(peer) {
    if (!socket) {
      notifyRef.current?.('Still connecting to the server. Try again in a moment.', 'info');
      return false;
    }
    if (callRef.current) {
      notifyRef.current?.('You are already in a call.', 'info');
      return false;
    }
    if (incomingRef.current) return false;
    const callId = randomCallId();
    pendingSignalsRef.current = [];
    pendingIceRef.current = [];
    const cur = { callId, peer, role: 'caller', state: 'ringing', muted: false, deafened: false, sharing: false, peerSharing: false, camera: false, peerCamera: false, startedAt: null };
    setCallBoth(cur);
    const ack = await new Promise((resolve) => {
      socket.emit('call:invite', { toUserId: peer.id, callId }, (res) => resolve(res || { ok: false, error: 'No response from the server.' }));
    });
    if (!ack.ok) {
      if (callRef.current?.callId === callId) cleanupCall();
      notifyRef.current?.(ack.error || 'Could not start the call.', 'error');
      return false;
    }
    return true;
  }

  async function acceptCall() {
    const inc = incomingRef.current;
    if (!inc || !socket) return;
    setIncomingBoth(null);
    pendingSignalsRef.current = [];
    pendingIceRef.current = [];
    const cur = { callId: inc.callId, peer: inc.fromUser, role: 'callee', state: 'connecting', muted: false, deafened: false, sharing: false, peerSharing: false, camera: false, peerCamera: false, startedAt: Date.now() };
    setCallBoth(cur);
    const ack = await new Promise((resolve) => {
      socket.emit('call:accept', { callId: inc.callId, toUserId: inc.fromUser.id }, (res) => resolve(res || { ok: false, error: 'No response from the server.' }));
    });
    if (!ack.ok) {
      cleanupCall();
      notifyRef.current?.(ack.error || 'This call is no longer available.', 'error');
      return;
    }
    await preparePeer(cur, { answerer: true });
  }

  function declineCall() {
    const inc = incomingRef.current;
    if (!inc) return;
    setIncomingBoth(null);
    socket?.emit('call:decline', { callId: inc.callId });
  }

  function hangup() {
    const cur = callRef.current;
    if (!cur) {
      declineCall();
      return;
    }
    if (socket) {
      if (cur.role === 'caller' && cur.state === 'ringing') socket.emit('call:cancel', { callId: cur.callId, toUserId: cur.peer.id });
      else socket.emit('call:end', { callId: cur.callId, toUserId: cur.peer.id });
    }
    cleanupCall();
    playLeaveSound();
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
    if (!track || !callRef.current || callRef.current.callId !== cur.callId) {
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
    const sender = pcRef.current?._videoSender;
    if (sender) {
      try {
        await sender.replaceTrack(track);
      } catch {
        // Ignore.
      }
    }
    const audioTrack = stream.getAudioTracks()[0];
    const audioSender = pcRef.current?._screenAudioSender;
    if (audioSender && audioTrack) {
      try {
        await audioSender.replaceTrack(audioTrack);
      } catch {
        // Ignore.
      }
    }
    updateCall({ sharing: true });
    emitCallSignal(cur.callId, cur.peer.id, { type: 'share', sharing: true });
    track.addEventListener('ended', () => {
      if (screenStreamRef.current === stream) stopScreenShare(true);
    });
    return true;
  }

  function stopScreenShare(sendSignal = true) {
    const cur = callRef.current;
    const stream = screenStreamRef.current;
    screenStreamRef.current = null;
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore.
        }
      }
    }
    const sender = pcRef.current?._videoSender;
    if (sender) {
      try {
        sender.replaceTrack(null).catch(() => {});
      } catch {
        // Ignore.
      }
    }
    const audioSender = pcRef.current?._screenAudioSender;
    if (audioSender) {
      try {
        audioSender.replaceTrack(null).catch(() => {});
      } catch {
        // Ignore.
      }
    }
    setLocalScreenStream(null);
    if (cur) {
      updateCall({ sharing: false });
      if (sendSignal) emitCallSignal(cur.callId, cur.peer.id, { type: 'share', sharing: false });
    }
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
    if (!track || !callRef.current || callRef.current.callId !== cur.callId) {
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
    const sender = pcRef.current?._cameraSender;
    if (sender) {
      try {
        await sender.replaceTrack(track);
      } catch {
        // Ignore.
      }
    }
    updateCall({ camera: true });
    emitCallSignal(cur.callId, cur.peer.id, { type: 'camera', on: true });
    track.addEventListener('ended', () => {
      if (cameraStreamRef.current === stream) stopCamera(true);
    });
    return true;
  }

  function stopCamera(sendSignal = true) {
    const cur = callRef.current;
    const stream = cameraStreamRef.current;
    cameraStreamRef.current = null;
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore.
        }
      }
    }
    const sender = pcRef.current?._cameraSender;
    if (sender) {
      try {
        sender.replaceTrack(null).catch(() => {});
      } catch {
        // Ignore.
      }
    }
    setLocalCameraStream(null);
    if (cur) {
      updateCall({ camera: false });
      if (sendSignal) emitCallSignal(cur.callId, cur.peer.id, { type: 'camera', on: false });
    }
  }

  function setPeerVolume(userId, value) {
    const volume = setUserVolume(userId, value);
    if (screenAudioElRef.current) screenAudioElRef.current.volume = volume;
    return volume;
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
    if (screenAudioElRef.current) screenAudioElRef.current.muted = deafened;
    if (soundsRef.current) playDeafenSound(deafened);
  }

  useEffect(() => {
    if (!socket) return;

    const onIncoming = ({ callId, fromUser }) => {
      if (callRef.current || incomingRef.current) {
        socket.emit('call:decline', { callId });
        return;
      }
      setIncomingBoth({ callId, fromUser });
    };

    const onAccepted = async ({ callId }) => {
      const cur = callRef.current;
      if (!cur || cur.callId !== callId || cur.role !== 'caller' || cur.state !== 'ringing') return;
      updateCall({ state: 'connecting' });
      const pc = await preparePeer(cur);
      if (!pc || !callRef.current || callRef.current.callId !== callId) return;
      try {
        const offer = await pc.createOffer({ offerToReceiveAudio: true });
        await pc.setLocalDescription(offer);
        emitCallSignal(callId, cur.peer.id, { type: 'offer', sdp: offer.sdp });
        // Tell the other side about a screen share or camera that started before they answered.
        if (callRef.current?.sharing) emitCallSignal(callId, cur.peer.id, { type: 'share', sharing: true });
        if (callRef.current?.camera) emitCallSignal(callId, cur.peer.id, { type: 'camera', on: true });
      } catch (err) {
        console.warn('[rovlo] could not create call offer', err);
        notifyRef.current?.('Could not start audio. Check your microphone and try again.', 'error');
        socket.emit('call:end', { callId, toUserId: cur.peer.id });
        cleanupCall();
      }
    };

    const onDeclined = ({ callId }) => {
      const cur = callRef.current;
      if (!cur || cur.callId !== callId) return;
      notifyRef.current?.(`${cur.peer.displayName} declined the call.`, 'info');
      cleanupCall();
    };

    const onEnded = ({ callId, reason }) => {
      // The caller hung up or disconnected before this incoming call was answered.
      const inc = incomingRef.current;
      if (inc && inc.callId === callId) {
        setIncomingBoth(null);
        return;
      }
      const cur = callRef.current;
      if (!cur || cur.callId !== callId) return;
      if (reason === 'disconnected') notifyRef.current?.(`${cur.peer.displayName} lost the connection. Call ended.`, 'info');
      else if (reason === 'cancelled') notifyRef.current?.(`${cur.peer.displayName} cancelled the call.`, 'info');
      cleanupCall();
    };

    const onSignal = ({ callId, data }) => {
      const cur = callRef.current;
      if (!cur || cur.callId !== callId) return;
      if (!peerReadyRef.current || !pcRef.current) {
        pendingSignalsRef.current.push(data);
        return;
      }
      processSignal(data);
    };

    const onDisconnect = () => {
      if (callRef.current) cleanupCall();
      if (incomingRef.current) setIncomingBoth(null);
    };

    socket.on('call:incoming', onIncoming);
    socket.on('call:accepted', onAccepted);
    socket.on('call:declined', onDeclined);
    socket.on('call:ended', onEnded);
    socket.on('call:signal', onSignal);
    socket.on('disconnect', onDisconnect);
    return () => {
      socket.off('call:incoming', onIncoming);
      socket.off('call:accepted', onAccepted);
      socket.off('call:declined', onDeclined);
      socket.off('call:ended', onEnded);
      socket.off('call:signal', onSignal);
      socket.off('disconnect', onDisconnect);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket]);

  useEffect(
    () => () => {
      // Component unmounting: release the microphone and peer connection.
      cleanupCall();
      setIncomingBoth(null);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  return {
    call,
    incoming,
    remoteStream,
    remoteScreenStream,
    localScreenStream,
    remoteCameraStream,
    localCameraStream,
    busy: !!(call || incoming),
    startCall,
    acceptCall,
    declineCall,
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
