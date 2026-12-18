import { useEffect, useRef, useState } from 'react';
import { RTC_CONFIG } from './useCall.js';
import { playMuteSound, playDeafenSound } from './sound.js';

/**
 * Voice channels (group voice). Every participant opens a peer connection to
 * every other participant (a small WebRTC mesh). New joiners send the offers.
 * Media is peer-to-peer; Socket.IO relays the signaling messages.
 */
export function useVoice(socket, { notify, sounds } = {}) {
  const [voice, setVoice] = useState(null); // { channelId, serverId, muted, deafened, selfSocketId }
  const [voiceStates, setVoiceStates] = useState({}); // channelId -> participants[]
  const voiceRef = useRef(null);
  const peersRef = useRef(new Map()); // socketId -> { pc, socketId, user, stream, pendingIce, remoteReady }
  const localStreamRef = useRef(null);
  const audioElsRef = useRef(new Map());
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
    audio.muted = !!voiceRef.current?.deafened;
    audio.play().catch(() => {
      // Autoplay can be blocked until the next click; the stream stays attached.
    });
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

  function cleanupVoice(emitLeave) {
    const current = voiceRef.current;
    if (current?.channelId && emitLeave && socket) socket.emit('voice:leave', { channelId: current.channelId });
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
    setVoiceBoth(null);
  }

  function sendVoiceSignal(channelId, toSocketId, data) {
    socket?.emit('voice:signal', { channelId, toSocketId, data });
  }

  function createPeer(socketId, user) {
    const existing = peersRef.current.get(socketId);
    if (existing) return existing;
    const pc = new RTCPeerConnection(RTC_CONFIG);
    const peer = { pc, socketId, user, stream: null, pendingIce: [], remoteReady: false };
    peersRef.current.set(socketId, peer);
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
    pc.onicecandidate = (e) => {
      const channelId = voiceRef.current?.channelId;
      if (!e.candidate || !channelId) return;
      const candidate = e.candidate.toJSON ? e.candidate.toJSON() : e.candidate;
      sendVoiceSignal(channelId, socketId, { type: 'candidate', candidate });
    };
    pc.ontrack = (e) => {
      const [incomingStream] = e.streams;
      if (!incomingStream) return;
      peer.stream = incomingStream;
      attachAudio(socketId, incomingStream);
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
    if (data.type === 'offer') {
      let peer = peersRef.current.get(fromSocketId);
      if (peer) {
        closePeer(fromSocketId);
        peer = null;
      }
      peer = createPeer(fromSocketId, { id: fromUserId });
      try {
        await peer.pc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
        peer.remoteReady = true;
        await flushIce(peer);
        const answer = await peer.pc.createAnswer();
        await peer.pc.setLocalDescription(answer);
        sendVoiceSignal(channelId, fromSocketId, { type: 'answer', sdp: answer.sdp });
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
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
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

    const next = { channelId: channel.id, serverId: server.id, muted: false, deafened: false, selfSocketId: res.selfSocketId };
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
      setVoiceStates((prev) => ({ ...prev, [channelId]: participants || [] }));
      const cur = voiceRef.current;
      if (cur && cur.channelId === channelId && !(participants || []).some((p) => p.socketId === cur.selfSocketId)) {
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
    joinVoice,
    leaveVoice,
    toggleMute,
    toggleDeafen,
  };
}
