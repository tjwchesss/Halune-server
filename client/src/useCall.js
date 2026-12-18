import { useEffect, useRef, useState } from 'react';
import { playCallConnectSound, playLeaveSound, playMuteSound, playDeafenSound } from './sound.js';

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

  const callRef = useRef(null);
  const incomingRef = useRef(null);
  const pcRef = useRef(null);
  const localStreamRef = useRef(null);
  const pendingSignalsRef = useRef([]);
  const pendingIceRef = useRef([]);
  const peerReadyRef = useRef(false);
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
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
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

  function createPeer(callId, peerId) {
    closePeer();
    const pc = new RTCPeerConnection(RTC_CONFIG);
    pcRef.current = pc;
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
    pc.onicecandidate = (e) => {
      if (e.candidate) {
        const candidate = e.candidate.toJSON ? e.candidate.toJSON() : e.candidate;
        emitCallSignal(callId, peerId, { type: 'candidate', candidate });
      }
    };
    pc.ontrack = (e) => {
      const [streamIn] = e.streams;
      if (streamIn) setRemoteStream(streamIn);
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
      if (data.type === 'offer') {
        await pc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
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

  async function preparePeer(cur) {
    const stream = await getMic();
    if (!callRef.current || callRef.current.callId !== cur.callId) {
      // The call ended while waiting for microphone permission.
      if (stream) stream.getTracks().forEach((t) => t.stop());
      return null;
    }
    localStreamRef.current = stream;
    const pc = createPeer(cur.callId, cur.peer.id);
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
    const cur = { callId, peer, role: 'caller', state: 'ringing', muted: false, deafened: false, startedAt: null };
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
    const cur = { callId: inc.callId, peer: inc.fromUser, role: 'callee', state: 'connecting', muted: false, deafened: false, startedAt: Date.now() };
    setCallBoth(cur);
    const ack = await new Promise((resolve) => {
      socket.emit('call:accept', { callId: inc.callId, toUserId: inc.fromUser.id }, (res) => resolve(res || { ok: false, error: 'No response from the server.' }));
    });
    if (!ack.ok) {
      cleanupCall();
      notifyRef.current?.(ack.error || 'This call is no longer available.', 'error');
      return;
    }
    await preparePeer(cur);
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
    busy: !!(call || incoming),
    startCall,
    acceptCall,
    declineCall,
    hangup,
    toggleMute,
    toggleDeafen,
  };
}
