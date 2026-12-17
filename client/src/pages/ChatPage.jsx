import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { API_URL, apiFetch } from '../api/client';
import { useAuth } from '../context/AuthContext';

export default function ChatPage() {
  const { user, token, logout } = useAuth();
  const [rooms, setRooms] = useState([]);
  const [ephemeralRooms, setEphemeralRooms] = useState([]);
  const [publicRooms, setPublicRooms] = useState([]);
  const [users, setUsers] = useState([]);
  const [activeRoom, setActiveRoom] = useState(null);
  const [messages, setMessages] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [text, setText] = useState('');
  const [newRoomName, setNewRoomName] = useState('');
  const [newRoomType, setNewRoomType] = useState('public');
  const [privateCode, setPrivateCode] = useState('');
  const [ephName, setEphName] = useState('');
  const [ephTtl, setEphTtl] = useState(3);
  const [ephCode, setEphCode] = useState('');
  const [nowMs, setNowMs] = useState(Date.now());
  const [inviteCodes, setInviteCodes] = useState({});
  const [revealingCode, setRevealingCode] = useState(false);
  const [typingUsers, setTypingUsers] = useState({});
  const [onlineUsers, setOnlineUsers] = useState({});
  const [connected, setConnected] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [hasNewMessages, setHasNewMessages] = useState(false);

  const socketRef = useRef(null);
  const activeRoomRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const messagesViewportRef = useRef(null);
  const messageEndRef = useRef(null);
  const skipNextAutoScrollRef = useRef(false);
  const forceScrollToBottomRef = useRef(false);
  const autoScrollEnabledRef = useRef(true);
  const previousMessageCountRef = useRef(0);
  activeRoomRef.current = activeRoom;

  const loadSidebar = async () => {
    const [myData, pubData, usrData, ephData] = await Promise.all([
      apiFetch('/api/rooms'),
      apiFetch('/api/rooms/public'),
      apiFetch('/api/users'),
      apiFetch('/api/ephemeral'),
    ]);
    setRooms(myData.rooms);
    setPublicRooms(pubData.rooms);
    setUsers(usrData.users);
    setEphemeralRooms(ephData.rooms);
  };

  useEffect(() => {
    const timer = setInterval(() => {
      const t = Date.now();
      setNowMs(t);
      setEphemeralRooms((prev) => prev.filter((r) => r.expiresAt > t));
      if (activeRoomRef.current?.type === 'ephemeral' && activeRoomRef.current.expiresAt <= t) {
        setActiveRoom(null);
        setMessages([]);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    loadSidebar();
  }, []);

  useEffect(() => {
    if (!token) return undefined;
    const socket = io(API_URL || '/', { auth: { token }, transports: ['websocket', 'polling'] });
    socketRef.current = socket;

    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));

    socket.on('message:new', ({ message }) => {
      const current = activeRoomRef.current;
      if (current && message.roomId === current._id) {
        setMessages((prev) => (prev.some((m) => m._id === message._id) ? prev : [...prev, message]));
        if (message.senderId?._id !== user.id && message.senderId !== user.id) {
          socket.emit('message:delivered', { roomId: current._id, messageIds: [message._id] });
          socket.emit('message:read', { roomId: current._id, upToMessageId: message._id });
        }
      } else {
        setRooms((prev) =>
          prev.map((r) =>
            r._id === message.roomId ? { ...r, unreadCount: (r.unreadCount || 0) + 1 } : r
          )
        );
      }
    });

    socket.on('message:status', ({ roomId, messageIds, status, userId: actorId, at }) => {
      if (activeRoomRef.current?._id !== roomId) return;
      setMessages((prev) =>
        prev.map((m) => {
          if (!messageIds.includes(m._id)) return m;
          if (status === 'delivered') {
            const set = new Set([...(m.deliveredTo || []), actorId]);
            return { ...m, deliveredTo: [...set] };
          }
          if (status === 'read') {
            const exists = (m.readBy || []).some((r) => r.userId === actorId);
            return exists
              ? m
              : { ...m, readBy: [...(m.readBy || []), { userId: actorId, readAt: at }] };
          }
          return m;
        })
      );
    });

    socket.on('typing:update', ({ roomId, userId: typerId, username, isTyping }) => {
      if (activeRoomRef.current?._id !== roomId) return;
      setTypingUsers((prev) => {
        const next = { ...prev };
        if (isTyping) next[typerId] = username;
        else delete next[typerId];
        return next;
      });
    });

    socket.on('presence:update', ({ userId: targetId, status }) => {
      setOnlineUsers((prev) => ({ ...prev, [targetId]: status === 'online' }));
    });

    socket.on('ephemeral:new', ({ message }) => {
      const current = activeRoomRef.current;
      if (current && current.type === 'ephemeral' && message.roomId === current._id) {
        setMessages((prev) => (prev.some((m) => m._id === message._id) ? prev : [...prev, message]));
      }
    });

    socket.on('ephemeral:invited', ({ room }) => {
      setEphemeralRooms((prev) => (prev.some((r) => r._id === room._id) ? prev : [...prev, room]));
      socket.emit('ephemeral:join', { roomId: room._id });
    });

    return () => socket.disconnect();
  }, [token, user.id]);

  const selectRoom = async (room) => {
    setActiveRoom(room);
    setSidebarOpen(false);
    setHasNewMessages(false);
    forceScrollToBottomRef.current = true;
    autoScrollEnabledRef.current = true;
    setTypingUsers({});
    if (room.type === 'ephemeral') {
      const data = await apiFetch(`/api/ephemeral/${room._id}/messages`);
      setMessages(data.messages);
      setNextCursor(null);
      setHasMore(false);
      return;
    }
    const data = await apiFetch(`/api/rooms/${room._id}/messages?limit=30`);
    setMessages(data.messages);
    setNextCursor(data.nextCursor);
    setHasMore(data.hasMore);
    setRooms((prev) => prev.map((r) => (r._id === room._id ? { ...r, unreadCount: 0 } : r)));

    const lastMsg = data.messages[data.messages.length - 1];
    if (lastMsg && socketRef.current) {
      socketRef.current.emit('message:read', { roomId: room._id, upToMessageId: lastMsg._id });
    }
  };

  const loadOlder = async () => {
    if (!activeRoom || !nextCursor) return;
    const viewport = messagesViewportRef.current;
    const previousScrollHeight = viewport?.scrollHeight || 0;
    const data = await apiFetch(`/api/rooms/${activeRoom._id}/messages?limit=30&cursor=${nextCursor}`);
    skipNextAutoScrollRef.current = true;
    setMessages((prev) => [...data.messages, ...prev]);
    setNextCursor(data.nextCursor);
    setHasMore(data.hasMore);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (viewport) {
          viewport.scrollTop += viewport.scrollHeight - previousScrollHeight;
        }
      });
    });
  };

  const handleMessagesScroll = (event) => {
    const viewport = event.currentTarget;
    const distanceFromBottom = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
    const isNearBottom = distanceFromBottom <= 72;
    autoScrollEnabledRef.current = isNearBottom;
    if (isNearBottom) setHasNewMessages(false);
  };

  const handleCreateRoom = async (e) => {
    e.preventDefault();
    if (!newRoomName.trim()) return;
    const { room, inviteCode } = await apiFetch('/api/rooms', {
      method: 'POST',
      body: JSON.stringify({ name: newRoomName.trim(), type: newRoomType }),
    });
    setNewRoomName('');
    setNewRoomType('public');
    if (inviteCode) {
      setInviteCodes((prev) => ({ ...prev, [room._id]: inviteCode }));
    }
    socketRef.current?.emit('room:join', { roomId: room._id });
    await loadSidebar();
    selectRoom(room);
  };

  const handleRevealInviteCode = async () => {
    if (!activeRoom || activeRoom.type !== 'private') return;
    setRevealingCode(true);
    try {
      const { inviteCode } = await apiFetch(`/api/rooms/${activeRoom._id}/invite-code`, {
        method: 'POST',
      });
      setInviteCodes((prev) => ({ ...prev, [activeRoom._id]: inviteCode }));
    } finally {
      setRevealingCode(false);
    }
  };

  const handleJoinPrivate = async (e) => {
    e.preventDefault();
    if (!privateCode.trim()) return;
    const { room } = await apiFetch('/api/rooms/join-private', {
      method: 'POST',
      body: JSON.stringify({ code: privateCode.trim() }),
    });
    setPrivateCode('');
    socketRef.current?.emit('room:join', { roomId: room._id });
    await loadSidebar();
    selectRoom(room);
  };

  const handleJoinPublic = async (roomId) => {
    const { room } = await apiFetch(`/api/rooms/${roomId}/join`, { method: 'POST' });
    socketRef.current?.emit('room:join', { roomId });
    await loadSidebar();
    selectRoom(room);
  };

  const handleStartDm = async (targetUserId) => {
    const { room } = await apiFetch('/api/rooms/dm', {
      method: 'POST',
      body: JSON.stringify({ targetUserId }),
    });
    socketRef.current?.emit('room:join', { roomId: room._id });
    await loadSidebar();
    selectRoom(room);
  };

  const handleSend = (e) => {
    e.preventDefault();
    if (!text.trim() || !activeRoom || !socketRef.current) return;
    const clientMsgId = crypto.randomUUID();
    const content = text.trim();
    setText('');
    const event = activeRoom.type === 'ephemeral' ? 'ephemeral:send' : 'message:send';
    if (activeRoom.type !== 'ephemeral') {
      socketRef.current.emit('typing:stop', { roomId: activeRoom._id });
    }
    socketRef.current.emit(event, { roomId: activeRoom._id, content, clientMsgId }, (ack) => {
      if (ack?.ok && ack.message) {
        setMessages((prev) =>
          prev.some((m) => m._id === ack.message._id) ? prev : [...prev, ack.message]
        );
      }
    });
  };

  const handleCreateEphemeral = async (e) => {
    e.preventDefault();
    if (!ephName.trim()) return;
    const { room } = await apiFetch('/api/ephemeral', {
      method: 'POST',
      body: JSON.stringify({ name: ephName.trim(), ttlMinutes: Number(ephTtl) }),
    });
    setEphName('');
    socketRef.current?.emit('ephemeral:join', { roomId: room._id });
    setEphemeralRooms((prev) => [...prev, room]);
    selectRoom(room);
  };

  const handleInviteEphemeral = async (targetUserId) => {
    if (!targetUserId || !activeRoom || activeRoom.type !== 'ephemeral') return;
    await apiFetch(`/api/ephemeral/${activeRoom._id}/invite`, {
      method: 'POST',
      body: JSON.stringify({ targetUserId }),
    });
  };

  const handleJoinEphemeral = async (e) => {
    e.preventDefault();
    if (!ephCode.trim()) return;
    const { room } = await apiFetch('/api/ephemeral/join', {
      method: 'POST',
      body: JSON.stringify({ code: ephCode.trim() }),
    });
    setEphCode('');
    socketRef.current?.emit('ephemeral:join', { roomId: room._id });
    setEphemeralRooms((prev) => (prev.some((r) => r._id === room._id) ? prev : [...prev, room]));
    selectRoom(room);
  };

  const formatCountdown = (expiresAt) => {
    const sec = Math.max(0, Math.floor((expiresAt - nowMs) / 1000));
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  };

  const handleTyping = (val) => {
    setText(val);
    if (!activeRoom || !socketRef.current) return;
    socketRef.current.emit('typing:start', { roomId: activeRoom._id });
    clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = setTimeout(() => {
      socketRef.current?.emit('typing:stop', { roomId: activeRoom._id });
    }, 1200);
  };

  const getRoomLabel = (room) => {
    if (room.type === 'ephemeral') return `⏱ ${room.name}`;
    if (room.type === 'public') return `# ${room.name}`;
    if (room.type === 'private') return `🔒 ${room.name}`;
    const other = (room.members || []).find((m) => (m.userId?._id || m.userId) !== user.id);
    return `@ ${other?.userId?.username || 'Direct Message'}`;
  };

  const isRoomOwner = (room) => (room?.createdBy?._id || room?.createdBy) === user.id;

  const getReceiptLabel = (msg) => {
    const sender = msg.senderId?._id || msg.senderId;
    if (sender !== user.id) return null;
    const readOthers = (msg.readBy || []).filter((r) => r.userId !== user.id);
    if (readOthers.length > 0) return 'Read';
    const delivOthers = (msg.deliveredTo || []).filter((id) => id !== user.id);
    if (delivOthers.length > 0) return 'Delivered';
    return 'Sent';
  };

  const typingList = Object.values(typingUsers);

  useEffect(() => {
    const previousCount = previousMessageCountRef.current;
    const receivedNewMessage = messages.length > previousCount;
    previousMessageCountRef.current = messages.length;

    if (skipNextAutoScrollRef.current) {
      skipNextAutoScrollRef.current = false;
      return;
    }

    if (forceScrollToBottomRef.current) {
      forceScrollToBottomRef.current = false;
      messageEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
      return;
    }

    if (!receivedNewMessage) return;

    if (autoScrollEnabledRef.current) {
      messageEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    } else {
      setHasNewMessages(true);
    }
  }, [messages]);

  useEffect(() => {
    // Keep the typing indicator visible without moving someone who is reading history.
    if (autoScrollEnabledRef.current) {
      messageEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
    }
  }, [typingUsers]);

  const jumpToLatest = () => {
    autoScrollEnabledRef.current = true;
    setHasNewMessages(false);
    messageEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  };

  return (
    <div className="app-shell flex h-[100dvh] overflow-hidden text-slate-100">
      {sidebarOpen && (
        <button
          type="button"
          aria-label="Close navigation"
          onClick={() => setSidebarOpen(false)}
          className="mobile-sidebar-backdrop"
        />
      )}
      {/* Sidebar */}
      <aside className={`chat-sidebar flex w-72 flex-col border-r border-white/10 bg-slate-950/75 backdrop-blur-xl ${sidebarOpen ? 'mobile-open' : ''}`}>
        <div className="sidebar-header flex items-center justify-between border-b border-white/10 p-4">
          <div className="sidebar-copy flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-400 to-cyan-400 font-black text-slate-950">P</div>
            <div>
              <div className="font-bold tracking-tight text-white">PulseChat</div>
              <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500">
                <span className={`h-1.5 w-1.5 rounded-full ${connected ? 'bg-emerald-400' : 'bg-amber-400'}`} />
                {connected ? 'Live now' : 'Reconnecting'}
              </div>
            </div>
          </div>
          <button
            onClick={logout}
            title="Log out"
            className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-slate-400 transition hover:bg-white/10 hover:text-white"
          >
            ↪
          </button>
        </div>

        <div className="room-form space-y-2 border-b border-white/10 p-3">
          <form onSubmit={handleCreateRoom} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto_auto] gap-2">
            <input
              value={newRoomName}
              onChange={(e) => setNewRoomName(e.target.value)}
              placeholder="Create a room..."
              className="min-w-0 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-white outline-none placeholder:text-slate-600 focus:border-indigo-400"
            />
            <select
              value={newRoomType}
              onChange={(e) => setNewRoomType(e.target.value)}
              aria-label="Room visibility"
              className="min-w-0 rounded-xl border border-white/10 bg-slate-900 px-2 py-2 text-[11px] text-slate-300 outline-none focus:border-indigo-400"
            >
              <option value="public">Public</option>
              <option value="private">Private</option>
            </select>
            <button title="Create room" className="shrink-0 rounded-xl bg-indigo-500 px-3 py-1.5 text-sm font-medium shadow-lg shadow-indigo-950/30 transition hover:bg-indigo-400">
              +
            </button>
          </form>
          <form onSubmit={handleJoinPrivate} className="flex gap-2">
            <input
              value={privateCode}
              onChange={(e) => setPrivateCode(e.target.value.toUpperCase())}
              placeholder="Private room code"
              className="flex-1 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs tracking-wider text-white outline-none placeholder:tracking-normal placeholder:text-slate-600 focus:border-cyan-400"
            />
            <button className="rounded-xl border border-cyan-400/20 bg-cyan-400/10 px-3 py-2 text-[11px] font-semibold text-cyan-300 transition hover:bg-cyan-400/20">
              Join
            </button>
          </form>
          <form onSubmit={handleCreateEphemeral} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto_auto] gap-2">
            <input
              value={ephName}
              onChange={(e) => setEphName(e.target.value)}
              placeholder="Ephemeral Redis chat..."
              className="min-w-0 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-white outline-none placeholder:text-slate-600 focus:border-amber-400"
            />
            <select
              value={ephTtl}
              onChange={(e) => setEphTtl(Number(e.target.value))}
              aria-label="Ephemeral TTL"
              className="min-w-0 rounded-xl border border-white/10 bg-slate-900 px-2 py-2 text-[11px] text-amber-300 outline-none focus:border-amber-400"
            >
              <option value={3}>3m</option>
              <option value={5}>5m</option>
              <option value={10}>10m</option>
            </select>
            <button title="Create ephemeral Redis room" className="shrink-0 rounded-xl bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-500">
              ⏱
            </button>
          </form>
          <form onSubmit={handleJoinEphemeral} className="flex gap-2">
            <input
              value={ephCode}
              onChange={(e) => setEphCode(e.target.value.toUpperCase())}
              placeholder="Ephemeral room code"
              className="flex-1 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs tracking-wider text-white outline-none placeholder:tracking-normal placeholder:text-slate-600 focus:border-amber-400"
            />
            <button className="rounded-xl border border-amber-400/20 bg-amber-400/10 px-3 py-2 text-[11px] font-semibold text-amber-300 transition hover:bg-amber-400/20">
              Join
            </button>
          </form>
          {activeRoom?.type === 'private' && isRoomOwner(activeRoom) && (
            <div className="rounded-xl border border-amber-400/20 bg-amber-400/10 px-3 py-2 text-[11px] text-amber-200">
              {inviteCodes[activeRoom._id] ? (
                <>
                  Share code: <span className="font-bold tracking-widest">{inviteCodes[activeRoom._id]}</span>
                </>
              ) : (
                <button
                  type="button"
                  onClick={handleRevealInviteCode}
                  disabled={revealingCode}
                  className="font-semibold text-amber-200 hover:text-white disabled:opacity-50"
                >
                  {revealingCode ? 'Generating code...' : 'Generate new share code'}
                </button>
              )}
            </div>
          )}
        </div>

        <div className="room-list scrollbar-thin flex-1 space-y-5 overflow-y-auto p-3">
          {ephemeralRooms.length > 0 && (
            <div>
              <div className="sidebar-section mb-2 flex items-center justify-between px-2 text-[10px] font-bold uppercase tracking-[.18em] text-amber-400">
                Ephemeral (Redis)
                <span>{ephemeralRooms.length}</span>
              </div>
              <div className="space-y-1">
                {ephemeralRooms.map((r) => (
                  <button
                    key={r._id}
                    onClick={() => selectRoom(r)}
                    className={`room-button flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm transition ${
                      activeRoom?._id === r._id ? 'bg-amber-500/20 text-amber-100 ring-1 ring-inset ring-amber-400/30' : 'text-slate-400 hover:bg-white/5 hover:text-slate-100'
                    }`}
                  >
                    <span className="truncate">{getRoomLabel(r)}</span>
                    <span className="font-mono text-[11px] text-amber-300">
                      {formatCountdown(r.expiresAt)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div>
            <div className="sidebar-section mb-2 flex items-center justify-between px-2 text-[10px] font-bold uppercase tracking-[.18em] text-slate-500">
              My Rooms
              <span>{rooms.length}</span>
            </div>
            <div className="space-y-1">
              {rooms.map((r) => (
                <button
                  key={r._id}
                  onClick={() => selectRoom(r)}
                    className={`room-button flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm transition ${
                    activeRoom?._id === r._id ? 'bg-indigo-500/20 text-indigo-100 ring-1 ring-inset ring-indigo-400/30' : 'text-slate-400 hover:bg-white/5 hover:text-slate-100'
                  }`}
                >
                  <span className="truncate">{getRoomLabel(r)}</span>
                  {r.unreadCount > 0 && (
                    <span className="rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                      {r.unreadCount}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="sidebar-section mb-2 px-2 text-[10px] font-bold uppercase tracking-[.18em] text-slate-500">
              Explore Public
            </div>
            <div className="space-y-1">
              {publicRooms
                .filter((pr) => !rooms.some((mr) => mr._id === pr._id))
                .map((pr) => (
                    <div key={pr._id} className="flex items-center justify-between rounded-lg px-2 py-1.5 text-xs">
                    <span className="truncate text-slate-300"># {pr.name}</span>
                    <button
                      onClick={() => handleJoinPublic(pr._id)}
                      className="text-indigo-400 hover:underline"
                    >
                      Join
                    </button>
                  </div>
                ))}
            </div>
          </div>

          <div>
            <div className="sidebar-section mb-2 px-2 text-[10px] font-bold uppercase tracking-[.18em] text-slate-500">
              Direct Messages
            </div>
            <div className="space-y-1">
              {users.map((u) => (
                <button
                  key={u.id}
                  onClick={() => handleStartDm(u.id)}
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs text-slate-400 transition hover:bg-white/5 hover:text-white"
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      onlineUsers[u.id] ? 'bg-emerald-400' : 'bg-slate-600'
                    }`}
                  />
                  <span>{u.username}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </aside>

      {/* Main chat */}
      <main className="chat-main flex min-w-0 flex-1 flex-col">
        {!activeRoom && (
          <div className="mobile-topbar">
            <button type="button" aria-label="Open navigation" onClick={() => setSidebarOpen(true)} className="mobile-menu-button">
              ☰
            </button>
            <span className="font-semibold text-white">PulseChat</span>
            <span className={`ml-auto h-2 w-2 rounded-full ${connected ? 'bg-emerald-400' : 'bg-amber-400'}`} />
          </div>
        )}
        {!activeRoom ? (
          <div className="flex flex-1 items-center justify-center p-8 text-center">
            <div className="max-w-sm">
              <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-3xl border border-indigo-400/20 bg-indigo-500/10 text-3xl">✦</div>
              <h2 className="text-xl font-semibold text-white">Your space to connect</h2>
              <p className="mt-2 text-sm leading-6 text-slate-500">Select a room from the sidebar or create a new one to start a conversation.</p>
            </div>
          </div>
        ) : (
          <>
            <header className="chat-main-header flex items-center justify-between border-b border-white/10 bg-slate-950/30 px-6 py-4">
              <div className="flex min-w-0 items-center gap-2">
                <button type="button" aria-label="Open navigation" onClick={() => setSidebarOpen(true)} className="mobile-menu-button mr-2 align-middle">
                  ☰
                </button>
                <div className="min-w-0">
                  <div className="font-semibold text-white">{getRoomLabel(activeRoom)}</div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    {activeRoom.type === 'ephemeral'
                      ? 'Ephemeral Redis room (auto-deletes)'
                      : activeRoom.type === 'public'
                        ? 'Public room'
                        : activeRoom.type === 'private'
                          ? 'Private room'
                          : 'Direct conversation'}
                  </div>
                </div>
              </div>
              {activeRoom.type === 'ephemeral' ? (
                <div className="flex flex-wrap items-center gap-2">
                  {activeRoom.inviteCode && (
                    <div className="rounded-lg border border-amber-400/20 bg-amber-400/10 px-2.5 py-1 text-[11px] text-amber-200">
                      Code: <span className="font-bold tracking-widest">{activeRoom.inviteCode}</span>
                    </div>
                  )}
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      handleInviteEphemeral(e.target.value);
                      e.target.value = '';
                    }}
                    className="rounded-lg border border-white/10 bg-slate-900 px-2 py-1 text-xs text-slate-200 outline-none"
                  >
                    <option value="" disabled>
                      + Invite
                    </option>
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.username}
                      </option>
                    ))}
                  </select>
                  <div className="rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 font-mono text-xs font-semibold text-amber-300">
                    ⏱ {formatCountdown(activeRoom.expiresAt)}
                  </div>
                </div>
              ) : (
                <div className="rounded-full border border-emerald-400/20 bg-emerald-400/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-300">Active</div>
              )}
            </header>

            <div className="relative min-h-0 flex-1">
              <div ref={messagesViewportRef} onScroll={handleMessagesScroll} className="chat-messages scrollbar-thin h-full space-y-4 overflow-y-auto p-6">
              {hasMore && (
                <div className="text-center">
                  <button
                    onClick={loadOlder}
                    className="rounded bg-slate-800 px-3 py-1 text-xs text-slate-300 hover:bg-slate-700"
                  >
                    Load older messages
                  </button>
                </div>
              )}

              {messages.map((m) => {
                const isMine = (m.senderId?._id || m.senderId) === user.id;
                const receipt = getReceiptLabel(m);
                return (
                  <div key={m._id} className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                    <div className="mb-1 px-1 text-[11px] font-medium text-slate-500">
                      {m.senderId?.username || 'User'}
                    </div>
                    <div
                      className={`message-bubble max-w-[min(42rem,85vw)] rounded-2xl px-4 py-2 text-sm ${
                        isMine ? 'rounded-br-md bg-gradient-to-br from-indigo-500 to-violet-500 text-white shadow-lg shadow-indigo-950/20' : 'rounded-bl-md border border-white/10 bg-white/5 text-slate-100'
                      }`}
                    >
                      {m.content}
                    </div>
                    {receipt && <span className="mt-0.5 text-[10px] text-slate-500">{receipt}</span>}
                  </div>
                );
              })}
                <div ref={messageEndRef} aria-hidden="true" className="h-px" />
              </div>
              {hasNewMessages && (
                <button type="button" onClick={jumpToLatest} className="jump-to-latest">
                  ↓ New messages
                </button>
              )}
            </div>

            <div className="typing-indicator px-6 py-1 text-xs italic text-slate-400" aria-live="polite">
              {typingList.length > 0 && (
                <span>
                  {typingList.join(', ')} {typingList.length === 1 ? 'is' : 'are'} typing...
                </span>
              )}
            </div>

            <form onSubmit={handleSend} className="chat-composer flex gap-2 border-t border-white/10 bg-slate-950/40 p-4">
              <input
                value={text}
                onChange={(e) => handleTyping(e.target.value)}
                placeholder="Type a message..."
                className="flex-1 rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white outline-none transition placeholder:text-slate-600 focus:border-indigo-400 focus:ring-4 focus:ring-indigo-500/10"
              />
              <button
                type="submit"
                className="rounded-2xl bg-indigo-500 px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-950/30 transition hover:bg-indigo-400"
              >
                Send
              </button>
            </form>
          </>
        )}
      </main>
    </div>
  );
}
