import { useEffect, useRef, useState } from 'react';
import { RTC_CONFIG } from './useCall.js';
import { playCallConnectSound, playLeaveSound, playMuteSound, playDeafenSound } from './sound.js';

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

  const callRef = useRef(null);
  const incomingRef = useRef(null);
  const participantsRef = useRef([]);
  const peersRef = useRef(new Map()); // socketId -> { pc, socketId, user, pendingIce, remoteReady }
  const localStreamRef = useRef(null);
  const audioElsRef = useRef(new Map());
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
      audioElsRef.current.set(socketId, audio);
    }
    audio.srcObject = stream;
    audio.muted = !!callRef.current?.deafened;
    audio.play().catch(() => {});
    setStreamTick((n) => n + 1);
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
  }

  function closeAllPeers() {
    for (const socketId of [...peersRef.current.keys()]) closePeer(socketId);
    for (const audio of audioElsRef.current.values()) {
      try {
        audio.pause();
        audio.srcObject = null;
      } catch {
        // Ignore.
      }
    }
    audioElsRef.current.clear();
  }

  function cleanupCall() {
    closeAllPeers();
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
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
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

  function createPeer(socketId, peerUser) {
    const existing = peersRef.current.get(socketId);
    if (existing) return existing;
    const audio = new RTCPeerConnection(RTC_CONFIG);
    const peer = { pc: audio, socketId, user: peerUser, pendingIce: [], remoteReady: false };
    peersRef.current.set(socketId, peer);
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
    audio.onicecandidate = (e) => {
      if (!e.candidate) return;
      const candidate = e.candidate.toJSON ? e.candidate.toJSON() : e.candidate;
      sendSignal(socketId, { type: 'candidate', candidate });
    };
    audio.ontrack = (e) => {
      const [streamIn] = e.streams;
      if (streamIn) attachAudio(socketId, streamIn);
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
    if (data.type === 'offer') {
      if (peersRef.current.has(fromSocketId)) closePeer(fromSocketId);
      const known = participantsRef.current.find((p) => p.socketId === fromSocketId);
      const peer = createPeer(fromSocketId, known?.user || { id: fromUserId, displayName: 'Member' });
      try {
        await peer.pc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
        peer.remoteReady = true;
        await flushIce(peer);
        const answer = await peer.pc.createAnswer();
        await peer.pc.setLocalDescription(answer);
        sendSignal(fromSocketId, { type: 'answer', sdp: answer.sdp });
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
    const cur = { callId, dmId: chat.id, chatName: chat.name || 'Group chat', role: 'caller', state: 'ringing', muted: false, deafened: false, startedAt: null };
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
    const cur = { callId, dmId: inc.dmId, chatName: inc.chatName || 'Group chat', role: 'callee', state: 'connecting', muted: false, deafened: false, startedAt: null, selfSocketId: ack.selfSocketId };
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
    busy: !!(call || incoming),
    startGroupCall,
    acceptGroupCall,
    declineGroupCall,
    hangup,
    toggleMute,
    toggleDeafen,
  };
}
