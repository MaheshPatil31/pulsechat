import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { API_URL, apiFetch } from '../api/client';
import { useAuth } from '../context/AuthContext';
import {
  AlertIcon,
  ArrowDownIcon,
  Avatar,
  BrandMark,
  CheckIcon,
  CloseIcon,
  CopyIcon,
  DoubleCheckIcon,
  GlobeIcon,
  HashIcon,
  KeyIcon,
  LockIcon,
  LogoutIcon,
  MenuIcon,
  MessageIcon,
  PlusIcon,
  SendIcon,
  SparkleIcon,
  TimerIcon,
  TrashIcon,
} from '../components/Icons';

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

  // Pure UI state for collapsible sidebar panels and copy feedback
  const [sidebarPanel, setSidebarPanel] = useState(null);
  const [copiedCode, setCopiedCode] = useState(null);
  const [roomToDelete, setRoomToDelete] = useState(null);
  const [deletingRoom, setDeletingRoom] = useState(false);
  const [deleteError, setDeleteError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);

  const socketRef = useRef(null);
  const activeRoomRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const messagesViewportRef = useRef(null);
  const messageEndRef = useRef(null);
  const skipNextAutoScrollRef = useRef(false);
  const forceScrollToBottomRef = useRef(false);
  const autoScrollEnabledRef = useRef(true);
  const previousMessageCountRef = useRef(0);
  const selectRequestIdRef = useRef(0);
  const copyTimerRef = useRef(null);
  const noticeTimerRef = useRef(null);
  activeRoomRef.current = activeRoom;

  const scrollToBottom = (behavior = 'auto') => {
    const viewport = messagesViewportRef.current;
    if (!viewport) return;
    if (behavior === 'smooth') {
      viewport.scrollTo({ top: viewport.scrollHeight, behavior: 'smooth' });
    } else {
      viewport.scrollTop = viewport.scrollHeight;
    }
  };

  const showNotice = (message) => {
    setNotice(message);
    clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setNotice(null), 4000);
  };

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
    return () => {
      clearTimeout(copyTimerRef.current);
      clearTimeout(noticeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!roomToDelete) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !deletingRoom) {
        setRoomToDelete(null);
        setDeleteError(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [roomToDelete, deletingRoom]);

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

    socket.on('room:deleted', ({ roomId, roomName, deletedBy }) => {
      setRooms((prev) => prev.filter((r) => r._id !== roomId));
      setPublicRooms((prev) => prev.filter((r) => r._id !== roomId));
      setRoomToDelete((prev) => (prev?._id === roomId ? null : prev));
      if (activeRoomRef.current?._id === roomId) {
        setActiveRoom(null);
        setMessages([]);
        setNextCursor(null);
        setHasMore(false);
        setTypingUsers({});
        setHasNewMessages(false);
        if (deletedBy !== user.id) {
          showNotice(`Public room "#${roomName || 'room'}" was deleted by its creator.`);
        }
      }
    });

    return () => socket.disconnect();
  }, [token, user.id]);

  const selectRoom = async (room) => {
    const requestId = ++selectRequestIdRef.current;
    setActiveRoom(room);
    setSidebarOpen(false);
    setHasNewMessages(false);
    setMessages([]);
    setNextCursor(null);
    setHasMore(false);
    setLoadingMessages(true);
    setLoadingOlder(false);
    previousMessageCountRef.current = 0;
    forceScrollToBottomRef.current = true;
    autoScrollEnabledRef.current = true;
    setTypingUsers({});

    try {
      if (room.type === 'ephemeral') {
        const data = await apiFetch(`/api/ephemeral/${room._id}/messages`);
        if (selectRequestIdRef.current !== requestId) return;
        forceScrollToBottomRef.current = true;
        setMessages((prev) => {
          const seen = new Set(data.messages.map((m) => m._id));
          return [...data.messages, ...prev.filter((m) => !seen.has(m._id))];
        });
        setNextCursor(null);
        setHasMore(false);
        return;
      }

      const data = await apiFetch(`/api/rooms/${room._id}/messages?limit=30`);
      if (selectRequestIdRef.current !== requestId) return;
      forceScrollToBottomRef.current = true;
      setMessages((prev) => {
        const seen = new Set(data.messages.map((m) => m._id));
        return [...data.messages, ...prev.filter((m) => !seen.has(m._id))];
      });
      setNextCursor(data.nextCursor);
      setHasMore(Boolean(data.hasMore));
      setRooms((prev) => prev.map((r) => (r._id === room._id ? { ...r, unreadCount: 0 } : r)));

      const lastMsg = data.messages[data.messages.length - 1];
      if (lastMsg && socketRef.current) {
        socketRef.current.emit('message:read', { roomId: room._id, upToMessageId: lastMsg._id });
      }
    } catch (err) {
      if (selectRequestIdRef.current !== requestId) return;
      showNotice(err.message || 'Failed to load messages');
    } finally {
      if (selectRequestIdRef.current === requestId) {
        setLoadingMessages(false);
      }
    }
  };

  const loadOlder = async () => {
    if (!activeRoom || !nextCursor || loadingOlder) return;
    const roomId = activeRoom._id;
    const viewport = messagesViewportRef.current;
    const previousScrollHeight = viewport?.scrollHeight || 0;
    setLoadingOlder(true);
    try {
      const data = await apiFetch(
        `/api/rooms/${roomId}/messages?limit=30&cursor=${nextCursor}`
      );
      if (activeRoomRef.current?._id !== roomId) return;
      skipNextAutoScrollRef.current = true;
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m._id));
        const older = data.messages.filter((m) => !seen.has(m._id));
        return [...older, ...prev];
      });
      setNextCursor(data.nextCursor);
      setHasMore(Boolean(data.hasMore));
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (viewport) {
            viewport.scrollTop += viewport.scrollHeight - previousScrollHeight;
          }
        });
      });
    } catch (err) {
      showNotice(err.message || 'Failed to load older messages');
    } finally {
      setLoadingOlder(false);
    }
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
    setSidebarPanel(null);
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
    setSidebarPanel(null);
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

  const openDeleteModal = (room) => {
    if (!room || room.type !== 'public' || !isRoomOwner(room)) return;
    setDeleteError(null);
    setRoomToDelete(room);
  };

  const closeDeleteModal = () => {
    if (deletingRoom) return;
    setRoomToDelete(null);
    setDeleteError(null);
  };

  const handleConfirmDeleteRoom = async () => {
    if (!roomToDelete || deletingRoom) return;
    setDeletingRoom(true);
    setDeleteError(null);
    const target = roomToDelete;
    try {
      await apiFetch(`/api/rooms/${target._id}`, { method: 'DELETE' });
      setRooms((prev) => prev.filter((r) => r._id !== target._id));
      setPublicRooms((prev) => prev.filter((r) => r._id !== target._id));
      if (activeRoomRef.current?._id === target._id) {
        setActiveRoom(null);
        setMessages([]);
        setNextCursor(null);
        setHasMore(false);
        setTypingUsers({});
        setHasNewMessages(false);
      }
      setRoomToDelete(null);
      showNotice(`Deleted "#${target.name}" and all chats inside it.`);
    } catch (err) {
      setDeleteError(err.message || 'Failed to delete room');
    } finally {
      setDeletingRoom(false);
    }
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
    setSidebarPanel(null);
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
    setSidebarPanel(null);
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
    if (room.type === 'ephemeral') return room.name;
    if (room.type === 'public') return room.name;
    if (room.type === 'private') return room.name;
    const other = (room.members || []).find((m) => (m.userId?._id || m.userId) !== user.id);
    return other?.userId?.username || 'Direct Message';
  };

  const getDmPeer = (room) => {
    if (room.type !== 'dm') return null;
    const other = (room.members || []).find((m) => (m.userId?._id || m.userId) !== user.id);
    return {
      id: other?.userId?._id || other?.userId,
      username: other?.userId?.username || 'Direct Message',
    };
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

  const formatMessageTime = (iso) => {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  };

  const copyCode = (code) => {
    if (!code) return;
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopiedCode(code);
    clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopiedCode(null), 1600);
  };

  const renderRoomGlyph = (room, active = false) => {
    if (room.type === 'dm') {
      const peer = getDmPeer(room);
      return (
        <Avatar
          name={peer?.username || 'DM'}
          size="xs"
          online={peer?.id ? Boolean(onlineUsers[peer.id]) : null}
        />
      );
    }
    const base =
      'flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset transition';
    if (room.type === 'ephemeral') {
      return (
        <span
          className={`${base} ${
            active
              ? 'bg-amber-400/20 text-amber-300 ring-amber-400/35'
              : 'bg-amber-500/10 text-amber-400/90 ring-amber-400/15'
          }`}
        >
          <TimerIcon className="h-3.5 w-3.5" />
        </span>
      );
    }
    if (room.type === 'private') {
      return (
        <span
          className={`${base} ${
            active
              ? 'bg-cyan-400/20 text-cyan-200 ring-cyan-400/35'
              : 'bg-white/[0.04] text-cyan-300/80 ring-white/[0.06]'
          }`}
        >
          <LockIcon className="h-3.5 w-3.5" />
        </span>
      );
    }
    return (
      <span
        className={`${base} ${
          active
            ? 'bg-indigo-400/25 text-indigo-100 ring-indigo-300/35'
            : 'bg-white/[0.04] text-slate-400 ring-white/[0.06]'
        }`}
      >
        <HashIcon className="h-3.5 w-3.5" />
      </span>
    );
  };

  const renderHeaderBadge = (room) => {
    if (room.type === 'dm') {
      const peer = getDmPeer(room);
      return (
        <Avatar
          name={peer?.username || 'DM'}
          size="md"
          online={peer?.id ? Boolean(onlineUsers[peer.id]) : null}
        />
      );
    }
    if (room.type === 'ephemeral') {
      return (
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300 ring-1 ring-inset ring-amber-400/30">
          <TimerIcon className="h-[18px] w-[18px]" />
        </div>
      );
    }
    if (room.type === 'private') {
      return (
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-300 ring-1 ring-inset ring-cyan-400/30">
          <LockIcon className="h-[18px] w-[18px]" />
        </div>
      );
    }
    return (
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-300 ring-1 ring-inset ring-indigo-400/30">
        <HashIcon className="h-[18px] w-[18px]" />
      </div>
    );
  };

  const typingList = Object.values(typingUsers);
  const availablePublicRooms = publicRooms.filter((pr) => !rooms.some((mr) => mr._id === pr._id));
  const onlineCount = users.filter((u) => onlineUsers[u.id]).length;
  const activeRemainingSec =
    activeRoom?.type === 'ephemeral'
      ? Math.max(0, Math.floor((activeRoom.expiresAt - nowMs) / 1000))
      : null;

  useEffect(() => {
    const previousCount = previousMessageCountRef.current;
    const receivedNewMessage = messages.length > previousCount;
    previousMessageCountRef.current = messages.length;

    if (skipNextAutoScrollRef.current) {
      skipNextAutoScrollRef.current = false;
      return;
    }

    if (forceScrollToBottomRef.current) {
      if (messages.length === 0) return;
      forceScrollToBottomRef.current = false;
      let innerFrame;
      const outerFrame = requestAnimationFrame(() => {
        innerFrame = requestAnimationFrame(() => scrollToBottom('auto'));
      });
      return () => {
        cancelAnimationFrame(outerFrame);
        if (innerFrame) cancelAnimationFrame(innerFrame);
      };
    }

    if (!receivedNewMessage) return;

    if (autoScrollEnabledRef.current) {
      scrollToBottom('smooth');
    } else {
      setHasNewMessages(true);
    }
  }, [messages]);

  const jumpToLatest = () => {
    autoScrollEnabledRef.current = true;
    setHasNewMessages(false);
    scrollToBottom('smooth');
  };

  const openPanelFromEmpty = (panel) => {
    setSidebarPanel(panel);
    setSidebarOpen(true);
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
      <aside
        className={`chat-sidebar flex w-[288px] shrink-0 flex-col border-r border-white/[0.07] bg-[#0c0f17]/90 backdrop-blur-2xl ${
          sidebarOpen ? 'mobile-open' : ''
        }`}
      >
        {/* Brand header */}
        <div className="sidebar-header flex items-center justify-between border-b border-white/[0.07] px-4 py-3.5">
          <div className="sidebar-copy flex items-center gap-3">
            <BrandMark size="md" />
            <div>
              <div className="text-[15px] font-bold tracking-tight text-white">PulseChat</div>
              <div className="mt-0.5 flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    connected ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]' : 'bg-amber-400 animate-pulse'
                  }`}
                />
                {connected ? 'Live' : 'Reconnecting...'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close sidebar"
            className="mobile-close-button h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-slate-400 transition hover:bg-white/[0.09] hover:text-white"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        {/* Compact action bar */}
        <div className="border-b border-white/[0.07] px-3 py-3">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => setSidebarPanel((prev) => (prev === 'create' ? null : 'create'))}
              className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                sidebarPanel === 'create'
                  ? 'border-indigo-400/50 bg-indigo-500/20 text-indigo-100 shadow-sm shadow-indigo-950/40'
                  : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:border-white/[0.14] hover:bg-white/[0.06] hover:text-white'
              }`}
            >
              <PlusIcon className="h-3.5 w-3.5" />
              New room
            </button>
            <button
              type="button"
              onClick={() => setSidebarPanel((prev) => (prev === 'join' ? null : 'join'))}
              className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                sidebarPanel === 'join'
                  ? 'border-cyan-400/45 bg-cyan-500/15 text-cyan-100 shadow-sm shadow-cyan-950/40'
                  : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:border-white/[0.14] hover:bg-white/[0.06] hover:text-white'
              }`}
            >
              <KeyIcon className="h-3.5 w-3.5" />
              Join code
            </button>
          </div>

          {sidebarPanel === 'create' && (
            <div className="animate-panel-in mt-2.5 space-y-2.5 rounded-2xl border border-white/[0.08] bg-[#090b11]/75 p-2.5">
              <form onSubmit={handleCreateRoom} className="space-y-1.5">
                <div className="flex items-center justify-between px-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  <span>Standard room</span>
                </div>
                <input
                  value={newRoomName}
                  onChange={(e) => setNewRoomName(e.target.value)}
                  placeholder="Room name..."
                  className="w-full rounded-lg border border-white/[0.09] bg-white/[0.04] px-2.5 py-1.5 text-xs text-white outline-none transition placeholder:text-slate-500 focus:border-indigo-400/80 focus:ring-2 focus:ring-indigo-500/15"
                />
                <div className="flex gap-1.5">
                  <select
                    value={newRoomType}
                    onChange={(e) => setNewRoomType(e.target.value)}
                    aria-label="Room visibility"
                    className="select-clean flex-1 rounded-lg border border-white/[0.09] bg-slate-900/90 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 outline-none focus:border-indigo-400/80"
                  >
                    <option value="public">Public</option>
                    <option value="private">Private</option>
                  </select>
                  <button
                    type="submit"
                    className="rounded-lg bg-indigo-500 px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-indigo-400"
                  >
                    Create
                  </button>
                </div>
              </form>

              <div className="h-px bg-white/[0.07]" />

              <form onSubmit={handleCreateEphemeral} className="space-y-1.5">
                <div className="flex items-center gap-1 px-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-400/90">
                  <TimerIcon className="h-3 w-3" />
                  <span>Temporary room</span>
                </div>
                <input
                  value={ephName}
                  onChange={(e) => setEphName(e.target.value)}
                  placeholder="Auto-deletes after timer..."
                  className="w-full rounded-lg border border-white/[0.09] bg-white/[0.04] px-2.5 py-1.5 text-xs text-white outline-none transition placeholder:text-slate-500 focus:border-amber-400/80 focus:ring-2 focus:ring-amber-500/15"
                />
                <div className="flex gap-1.5">
                  <select
                    value={ephTtl}
                    onChange={(e) => setEphTtl(Number(e.target.value))}
                    aria-label="Temporary room duration"
                    className="select-clean flex-1 rounded-lg border border-white/[0.09] bg-slate-900/90 px-2.5 py-1.5 text-[11px] font-medium text-amber-300 outline-none focus:border-amber-400/80"
                  >
                    <option value={3}>3 minutes</option>
                    <option value={5}>5 minutes</option>
                    <option value={10}>10 minutes</option>
                  </select>
                  <button
                    type="submit"
                    className="rounded-lg bg-amber-600 px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-amber-500"
                  >
                    Start
                  </button>
                </div>
              </form>
            </div>
          )}

          {sidebarPanel === 'join' && (
            <div className="animate-panel-in mt-2.5 space-y-2.5 rounded-2xl border border-white/[0.08] bg-[#090b11]/75 p-2.5">
              <form onSubmit={handleJoinPrivate} className="space-y-1.5">
                <div className="flex items-center gap-1 px-0.5 text-[10px] font-semibold uppercase tracking-wider text-cyan-300/90">
                  <LockIcon className="h-3 w-3" />
                  <span>Private room code</span>
                </div>
                <div className="flex gap-1.5">
                  <input
                    value={privateCode}
                    onChange={(e) => setPrivateCode(e.target.value.toUpperCase())}
                    placeholder="ENTER CODE"
                    className="min-w-0 flex-1 rounded-lg border border-white/[0.09] bg-white/[0.04] px-2.5 py-1.5 font-mono text-xs tracking-wider text-white outline-none transition placeholder:font-sans placeholder:tracking-normal placeholder:text-slate-500 focus:border-cyan-400/80 focus:ring-2 focus:ring-cyan-500/15"
                  />
                  <button
                    type="submit"
                    className="shrink-0 rounded-lg border border-cyan-400/25 bg-cyan-400/15 px-3 py-1.5 text-[11px] font-semibold text-cyan-200 transition hover:bg-cyan-400/25"
                  >
                    Join
                  </button>
                </div>
              </form>

              <div className="h-px bg-white/[0.07]" />

              <form onSubmit={handleJoinEphemeral} className="space-y-1.5">
                <div className="flex items-center gap-1 px-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-400/90">
                  <TimerIcon className="h-3 w-3" />
                  <span>Temporary room code</span>
                </div>
                <div className="flex gap-1.5">
                  <input
                    value={ephCode}
                    onChange={(e) => setEphCode(e.target.value.toUpperCase())}
                    placeholder="ENTER CODE"
                    className="min-w-0 flex-1 rounded-lg border border-white/[0.09] bg-white/[0.04] px-2.5 py-1.5 font-mono text-xs tracking-wider text-white outline-none transition placeholder:font-sans placeholder:tracking-normal placeholder:text-slate-500 focus:border-amber-400/80 focus:ring-2 focus:ring-amber-500/15"
                  />
                  <button
                    type="submit"
                    className="shrink-0 rounded-lg border border-amber-400/25 bg-amber-400/15 px-3 py-1.5 text-[11px] font-semibold text-amber-200 transition hover:bg-amber-400/25"
                  >
                    Join
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>

        {/* Scrollable lists */}
        <div className="room-list scrollbar-thin flex-1 space-y-5 overflow-y-auto px-3 py-3.5">
          {ephemeralRooms.length > 0 && (
            <div>
              <div className="sidebar-section mb-1.5 flex items-center justify-between px-2 text-[10px] font-bold uppercase tracking-[0.14em] text-amber-400/90">
                <span className="flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400" />
                  Temporary
                </span>
                <span className="rounded-md bg-amber-400/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                  {ephemeralRooms.length}
                </span>
              </div>
              <div className="space-y-0.5">
                {ephemeralRooms.map((r) => {
                  const isActive = activeRoom?._id === r._id;
                  const lowTime = r.expiresAt - nowMs < 60_000;
                  return (
                    <button
                      key={r._id}
                      onClick={() => selectRoom(r)}
                      className={`room-button group flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-[13px] transition ${
                        isActive
                          ? 'bg-amber-500/15 font-medium text-amber-100 ring-1 ring-inset ring-amber-400/30'
                          : 'text-slate-300 hover:bg-white/[0.045] hover:text-white'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        {renderRoomGlyph(r, isActive)}
                        <span className="truncate">{getRoomLabel(r)}</span>
                      </span>
                      <span
                        className={`shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                          lowTime
                            ? 'bg-rose-500/15 text-rose-300'
                            : 'bg-amber-500/10 text-amber-300'
                        }`}
                      >
                        {formatCountdown(r.expiresAt)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <div className="sidebar-section mb-1.5 flex items-center justify-between px-2 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">
              <span>My Rooms</span>
              <span className="rounded-md bg-white/[0.05] px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                {rooms.length}
              </span>
            </div>
            {rooms.length === 0 ? (
              <p className="px-2.5 py-2 text-xs text-slate-500">No rooms yet. Create or join one above.</p>
            ) : (
              <div className="space-y-0.5">
                {rooms.map((r) => {
                  const isActive = activeRoom?._id === r._id;
                  const canDelete = r.type === 'public' && isRoomOwner(r);
                  return (
                    <div
                      key={r._id}
                      className={`group flex items-center gap-1 rounded-xl transition ${
                        isActive
                          ? 'bg-indigo-500/18 font-medium text-white ring-1 ring-inset ring-indigo-400/35'
                          : 'text-slate-300 hover:bg-white/[0.045] hover:text-white'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => selectRoom(r)}
                        className="room-button flex min-w-0 flex-1 items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-[13px]"
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          {renderRoomGlyph(r, isActive)}
                          <span className="truncate">{getRoomLabel(r)}</span>
                        </span>
                        {r.unreadCount > 0 && (
                          <span className="shrink-0 rounded-full bg-indigo-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white shadow-sm shadow-indigo-950/60">
                            {r.unreadCount}
                          </span>
                        )}
                      </button>
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => openDeleteModal(r)}
                          title="Delete public room"
                          aria-label={`Delete ${r.name}`}
                          className={`mr-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-rose-500/15 hover:text-rose-300 focus:opacity-100 ${
                            isActive ? 'opacity-80' : 'opacity-0 group-hover:opacity-100'
                          }`}
                        >
                          <TrashIcon className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {availablePublicRooms.length > 0 && (
            <div>
              <div className="sidebar-section mb-1.5 flex items-center justify-between px-2 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">
                <span className="flex items-center gap-1.5">
                  <GlobeIcon className="h-3 w-3 text-slate-500" />
                  Explore Public
                </span>
                <span className="font-mono text-[10px] text-slate-500">
                  {availablePublicRooms.length}
                </span>
              </div>
              <div className="space-y-0.5">
                {availablePublicRooms.map((pr) => (
                  <div
                    key={pr._id}
                    className="group flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-[13px] transition hover:bg-white/[0.04]"
                  >
                    <span className="flex min-w-0 items-center gap-2 text-slate-400 group-hover:text-slate-200">
                      <HashIcon className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                      <span className="truncate">{pr.name}</span>
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      {isRoomOwner(pr) && (
                        <button
                          type="button"
                          onClick={() => openDeleteModal(pr)}
                          title="Delete public room"
                          aria-label={`Delete ${pr.name}`}
                          className="flex h-6 w-6 items-center justify-center rounded-lg text-slate-500 opacity-0 transition hover:bg-rose-500/15 hover:text-rose-300 focus:opacity-100 group-hover:opacity-100"
                        >
                          <TrashIcon className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        onClick={() => handleJoinPublic(pr._id)}
                        className="shrink-0 rounded-lg border border-indigo-400/20 bg-indigo-500/10 px-2 py-0.5 text-[11px] font-semibold text-indigo-300 transition hover:bg-indigo-500/25 hover:text-white"
                      >
                        Join
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <div className="sidebar-section mb-1.5 flex items-center justify-between px-2 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">
              <span>Direct Messages</span>
              {onlineCount > 0 && (
                <span className="flex items-center gap-1 font-mono text-[10px] text-emerald-400">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  {onlineCount}
                </span>
              )}
            </div>
            {users.length === 0 ? (
              <p className="px-2.5 py-2 text-xs text-slate-500">No other members yet.</p>
            ) : (
              <div className="space-y-0.5">
                {users.map((u) => {
                  const isOnline = Boolean(onlineUsers[u.id]);
                  return (
                    <button
                      key={u.id}
                      onClick={() => handleStartDm(u.id)}
                      className="group flex w-full items-center justify-between gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-[13px] text-slate-300 transition hover:bg-white/[0.045] hover:text-white"
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Avatar name={u.username} size="xs" online={isOnline} />
                        <span className="truncate">{u.username}</span>
                      </span>
                      <span className="text-[10px] font-medium text-slate-600 opacity-0 transition group-hover:opacity-100">
                        Message
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Current user footer */}
        <div className="flex items-center justify-between gap-2 border-t border-white/[0.07] bg-[#090b11]/60 px-3.5 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <Avatar name={user.username || user.email || '?'} size="md" online={connected} />
            <div className="min-w-0">
              <div className="truncate text-[13px] font-semibold text-white">
                {user.username || 'Account'}
              </div>
              <div className="truncate text-[11px] text-slate-400">
                {connected ? 'Online' : 'Offline'}
              </div>
            </div>
          </div>
          <button
            onClick={logout}
            title="Log out"
            aria-label="Log out"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.03] text-slate-400 transition hover:border-rose-400/30 hover:bg-rose-500/10 hover:text-rose-300"
          >
            <LogoutIcon className="h-4 w-4" />
          </button>
        </div>
      </aside>

      {/* Main chat */}
      <main className="chat-main chat-canvas flex min-h-0 min-w-0 flex-1 flex-col">
        {!activeRoom && (
          <div className="mobile-topbar">
            <button
              type="button"
              aria-label="Open navigation"
              onClick={() => setSidebarOpen(true)}
              className="mobile-menu-button"
            >
              <MenuIcon className="h-4 w-4" />
            </button>
            <BrandMark size="sm" />
            <span className="text-sm font-bold tracking-tight text-white">PulseChat</span>
            <span
              className={`ml-auto h-2 w-2 rounded-full ${
                connected ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]' : 'bg-amber-400'
              }`}
            />
          </div>
        )}

        {!activeRoom ? (
          <div className="flex flex-1 items-center justify-center p-6 sm:p-10">
            <div className="w-full max-w-md text-center">
              <div className="animate-float-slow mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-2xl border border-indigo-400/25 bg-gradient-to-br from-indigo-500/20 to-cyan-500/10 text-indigo-300 shadow-[0_12px_40px_rgba(99,102,241,0.18)]">
                <SparkleIcon className="h-7 w-7" />
              </div>
              <h2 className="text-2xl font-semibold tracking-tight text-white">
                Welcome to PulseChat
              </h2>
              <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-slate-400">
                Pick a conversation from the sidebar, spin up a public or private room, or start a
                self-destructing temporary chat.
              </p>

              <div className="mt-7 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => openPanelFromEmpty('create')}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-500 px-4 py-2.5 text-xs font-semibold text-white shadow-lg shadow-indigo-950/40 ring-1 ring-inset ring-white/15 transition hover:bg-indigo-400"
                >
                  <PlusIcon className="h-4 w-4" />
                  Create a room
                </button>
                <button
                  type="button"
                  onClick={() => openPanelFromEmpty('join')}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-xs font-semibold text-slate-200 transition hover:border-cyan-400/35 hover:bg-cyan-400/10 hover:text-cyan-100"
                >
                  <KeyIcon className="h-4 w-4" />
                  Join with code
                </button>
              </div>

              <div className="mt-8 grid grid-cols-3 gap-2.5 text-left">
                <div className="rounded-xl border border-white/[0.06] bg-white/[0.025] p-3">
                  <HashIcon className="h-4 w-4 text-indigo-400" />
                  <div className="mt-2 text-xs font-semibold text-slate-200">Public</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">Open channels</div>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-white/[0.025] p-3">
                  <LockIcon className="h-4 w-4 text-cyan-400" />
                  <div className="mt-2 text-xs font-semibold text-slate-200">Private</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">Code access</div>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-white/[0.025] p-3">
                  <TimerIcon className="h-4 w-4 text-amber-400" />
                  <div className="mt-2 text-xs font-semibold text-slate-200">Temporary</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">Auto-expires</div>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* Active room header */}
            <header className="chat-main-header flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] bg-[#0c0f17]/75 px-5 py-3 backdrop-blur-xl">
              <div className="flex min-w-0 items-center gap-3">
                <button
                  type="button"
                  aria-label="Open navigation"
                  onClick={() => setSidebarOpen(true)}
                  className="mobile-menu-button"
                >
                  <MenuIcon className="h-4 w-4" />
                </button>
                {renderHeaderBadge(activeRoom)}
                <div className="min-w-0">
                  <div className="truncate text-[15px] font-semibold tracking-tight text-white">
                    {getRoomLabel(activeRoom)}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-400">
                    {activeRoom.type === 'ephemeral'
                      ? 'Temporary room · auto-deletes when timer ends'
                      : activeRoom.type === 'public'
                        ? 'Public room'
                        : activeRoom.type === 'private'
                          ? 'Private invite-only room'
                          : onlineUsers[getDmPeer(activeRoom)?.id]
                            ? 'Online now'
                            : 'Direct conversation'}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {activeRoom.type === 'private' && isRoomOwner(activeRoom) && (
                  inviteCodes[activeRoom._id] ? (
                    <button
                      type="button"
                      onClick={() => copyCode(inviteCodes[activeRoom._id])}
                      title="Copy invite code"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/25 bg-cyan-400/10 px-2.5 py-1.5 text-[11px] font-medium text-cyan-200 transition hover:bg-cyan-400/20"
                    >
                      <span className="text-cyan-300/75">Code:</span>
                      <span className="font-mono font-bold tracking-widest">
                        {inviteCodes[activeRoom._id]}
                      </span>
                      {copiedCode === inviteCodes[activeRoom._id] ? (
                        <CheckIcon className="h-3.5 w-3.5 text-emerald-300" />
                      ) : (
                        <CopyIcon className="h-3.5 w-3.5 text-cyan-300/80" />
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleRevealInviteCode}
                      disabled={revealingCode}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/25 bg-cyan-400/10 px-2.5 py-1.5 text-[11px] font-semibold text-cyan-200 transition hover:bg-cyan-400/20 disabled:opacity-50"
                    >
                      <KeyIcon className="h-3.5 w-3.5" />
                      {revealingCode ? 'Generating...' : 'Share code'}
                    </button>
                  )
                )}

                {activeRoom.type === 'public' && isRoomOwner(activeRoom) && (
                  <button
                    type="button"
                    onClick={() => openDeleteModal(activeRoom)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/25 bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-rose-200 transition hover:border-rose-400/45 hover:bg-rose-500/20 hover:text-white"
                  >
                    <TrashIcon className="h-3.5 w-3.5" />
                    Delete room
                  </button>
                )}

                {activeRoom.type === 'ephemeral' ? (
                  <>
                    {activeRoom.inviteCode && (
                      <button
                        type="button"
                        onClick={() => copyCode(activeRoom.inviteCode)}
                        title="Copy temporary room code"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/25 bg-amber-400/10 px-2.5 py-1.5 text-[11px] text-amber-200 transition hover:bg-amber-400/20"
                      >
                        <span className="text-amber-300/75">Code:</span>
                        <span className="font-mono font-bold tracking-widest">
                          {activeRoom.inviteCode}
                        </span>
                        {copiedCode === activeRoom.inviteCode ? (
                          <CheckIcon className="h-3.5 w-3.5 text-emerald-300" />
                        ) : (
                          <CopyIcon className="h-3.5 w-3.5 text-amber-300/80" />
                        )}
                      </button>
                    )}
                    <select
                      defaultValue=""
                      onChange={(e) => {
                        handleInviteEphemeral(e.target.value);
                        e.target.value = '';
                      }}
                      aria-label="Invite user to temporary room"
                      className="select-clean rounded-lg border border-white/10 bg-slate-900/90 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 outline-none transition hover:border-white/20 focus:border-amber-400/70"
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
                    <div
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-xs font-semibold ${
                        activeRemainingSec !== null && activeRemainingSec < 60
                          ? 'border-rose-400/40 bg-rose-500/15 text-rose-200'
                          : 'border-amber-400/30 bg-amber-400/10 text-amber-300'
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 animate-pulse rounded-full ${
                          activeRemainingSec !== null && activeRemainingSec < 60
                            ? 'bg-rose-400'
                            : 'bg-amber-400'
                        }`}
                      />
                      {formatCountdown(activeRoom.expiresAt)}
                    </div>
                  </>
                ) : (
                  <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/20 bg-emerald-400/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    Active
                  </div>
                )}
              </div>
            </header>

            {/* Messages area */}
            <div className="relative min-h-0 flex-1">
              <div
                ref={messagesViewportRef}
                onScroll={handleMessagesScroll}
                className="chat-messages scrollbar-thin h-full overflow-y-auto px-5 py-5 sm:px-7"
              >
                <div className="mx-auto flex min-h-full max-w-4xl flex-col">
                  {hasMore && (
                    <div className="pointer-events-none sticky top-0 z-10 mb-5 flex shrink-0 justify-center">
                      <button
                        type="button"
                        onClick={loadOlder}
                        disabled={loadingOlder}
                        className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-[#121622]/90 px-3.5 py-1.5 text-[11px] font-medium text-slate-200 shadow-lg shadow-black/40 backdrop-blur-md transition hover:border-white/25 hover:bg-[#1a2033] hover:text-white disabled:opacity-60"
                      >
                        {loadingOlder ? 'Loading...' : 'Load older messages'}
                      </button>
                    </div>
                  )}

                  {loadingMessages && messages.length === 0 ? (
                    <div className="flex flex-1 items-center justify-center py-12 text-xs text-slate-400">
                      <span className="inline-flex items-center gap-2">
                        <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-indigo-400/30 border-t-indigo-400" />
                        Loading messages...
                      </span>
                    </div>
                  ) : messages.length === 0 ? (
                    <div className="flex flex-1 flex-col items-center justify-center py-12 text-center">
                      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.03] text-slate-400">
                        <MessageIcon className="h-5 w-5" />
                      </div>
                      <p className="text-sm font-medium text-slate-200">No messages here yet</p>
                      <p className="mt-1 max-w-xs text-xs text-slate-500">
                        {activeRoom.type === 'ephemeral'
                          ? 'Messages in this room disappear automatically when the countdown ends.'
                          : 'Send the first message to kick off the conversation.'}
                      </p>
                    </div>
                  ) : (
                    <div className="mt-auto">
                      {messages.map((m, idx) => {
                        const senderId = m.senderId?._id || m.senderId;
                        const senderName = m.senderId?.username || 'User';
                        const isMine = senderId === user.id;
                        const prevMsg = messages[idx - 1];
                        const nextMsg = messages[idx + 1];
                        const prevSenderId = prevMsg ? prevMsg.senderId?._id || prevMsg.senderId : null;
                        const nextSenderId = nextMsg ? nextMsg.senderId?._id || nextMsg.senderId : null;
                        const isGroupStart = prevSenderId !== senderId;
                        const isGroupEnd = nextSenderId !== senderId;
                        const receipt = getReceiptLabel(m);
                        const timeLabel = formatMessageTime(m.createdAt);

                        return (
                          <div
                            key={m._id}
                            className={`animate-msg-in flex flex-col ${
                              isMine ? 'items-end' : 'items-start'
                            } ${idx === 0 ? '' : isGroupStart ? 'mt-4' : 'mt-1'}`}
                          >
                            <div
                              className={`flex max-w-[min(40rem,86%)] items-end gap-2.5 ${
                                isMine ? 'flex-row-reverse' : 'flex-row'
                              }`}
                            >
                              {!isMine && (
                                <div className="w-7 shrink-0">
                                  {isGroupEnd && <Avatar name={senderName} size="sm" />}
                                </div>
                              )}

                              <div className={`flex min-w-0 flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                                {isGroupStart && (
                                  <div
                                    className={`mb-1 flex items-center gap-2 px-1 text-[11px] ${
                                      isMine ? 'flex-row-reverse' : ''
                                    }`}
                                  >
                                    <span className="font-semibold text-slate-300">
                                      {isMine ? 'You' : senderName}
                                    </span>
                                    {timeLabel && (
                                      <span className="text-[10px] text-slate-500">{timeLabel}</span>
                                    )}
                                  </div>
                                )}
                                <div
                                  className={`message-bubble rounded-2xl px-3.5 py-2 text-[14px] leading-relaxed ${
                                    isMine
                                      ? `bg-gradient-to-br from-indigo-500 to-indigo-600 text-white shadow-[0_6px_20px_rgba(79,70,229,0.28)] ring-1 ring-inset ring-white/10 ${
                                          isGroupEnd ? 'rounded-br-md' : ''
                                        } ${!isGroupStart ? 'rounded-tr-md' : ''}`
                                      : `border border-white/[0.08] bg-[#141926] text-slate-100 shadow-sm ${
                                          isGroupEnd ? 'rounded-bl-md' : ''
                                        } ${!isGroupStart ? 'rounded-tl-md' : ''}`
                                  }`}
                                >
                                  {m.content}
                                </div>
                              </div>
                            </div>

                            {isMine && receipt && isGroupEnd && (
                              <div className="mt-1 flex items-center gap-1 pr-1 text-[10px] font-medium">
                                {receipt === 'Read' ? (
                                  <>
                                    <DoubleCheckIcon className="h-3.5 w-3.5 text-cyan-400" />
                                    <span className="text-cyan-400/90">Read</span>
                                  </>
                                ) : receipt === 'Delivered' ? (
                                  <>
                                    <DoubleCheckIcon className="h-3.5 w-3.5 text-slate-500" />
                                    <span className="text-slate-500">Delivered</span>
                                  </>
                                ) : (
                                  <>
                                    <CheckIcon className="h-3 w-3 text-slate-500" />
                                    <span className="text-slate-500">Sent</span>
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <div ref={messageEndRef} aria-hidden="true" className="h-px" />
                </div>
              </div>

              {/* Floating typing indicator: 0px layout shift and 0px blank strip when idle */}
              {typingList.length > 0 && (
                <div
                  className="pointer-events-none absolute bottom-2 left-3 right-3 z-10 flex justify-start sm:left-6 sm:right-6"
                  aria-live="polite"
                >
                  <div className="mx-auto w-full max-w-4xl">
                    <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#121622]/90 px-2.5 py-1 text-xs text-slate-300 shadow-lg shadow-black/40 backdrop-blur-md">
                      <span className="inline-flex items-center gap-0.5">
                        <span className="typing-dot" />
                        <span className="typing-dot" />
                        <span className="typing-dot" />
                      </span>
                      <span className="italic">
                        <span className="font-medium not-italic text-slate-200">
                          {typingList.join(', ')}
                        </span>{' '}
                        {typingList.length === 1 ? 'is' : 'are'} typing...
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {hasNewMessages && (
                <button type="button" onClick={jumpToLatest} className="jump-to-latest">
                  <ArrowDownIcon className="h-3.5 w-3.5" />
                  New messages
                </button>
              )}
            </div>

            {/* Composer */}
            <form
              onSubmit={handleSend}
              className="chat-composer border-t border-white/[0.07] bg-[#0c0f17]/75 px-4 py-3 backdrop-blur-xl sm:px-6 sm:py-3.5"
            >
              <div className="mx-auto flex max-w-4xl items-center gap-2 rounded-2xl border border-white/10 bg-[#121622]/90 p-1.5 pl-4 shadow-inner transition focus-within:border-indigo-400/60 focus-within:ring-4 focus-within:ring-indigo-500/10">
                <input
                  value={text}
                  onChange={(e) => handleTyping(e.target.value)}
                  placeholder={`Message ${getRoomLabel(activeRoom)}...`}
                  className="min-w-0 flex-1 bg-transparent py-2 text-sm text-white outline-none placeholder:text-slate-500"
                />
                <button
                  type="submit"
                  disabled={!text.trim()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-indigo-500 px-4 py-2 text-xs font-semibold text-white shadow-md shadow-indigo-950/50 transition hover:bg-indigo-400 active:scale-[0.98] disabled:bg-white/[0.07] disabled:text-slate-500 disabled:shadow-none"
                >
                  <span className="hidden sm:inline">Send</span>
                  <SendIcon className="h-3.5 w-3.5" />
                </button>
              </div>
            </form>
          </>
        )}
      </main>

      {notice && (
        <div
          role="status"
          aria-live="polite"
          className="animate-panel-in fixed bottom-5 right-5 z-50 flex max-w-sm items-center gap-2.5 rounded-xl border border-white/10 bg-[#121622]/95 px-3.5 py-2.5 text-xs font-medium text-slate-200 shadow-2xl backdrop-blur-xl"
        >
          <AlertIcon className="h-4 w-4 shrink-0 text-indigo-300" />
          <span className="min-w-0 flex-1">{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss notification"
            className="text-slate-400 transition hover:text-white"
          >
            <CloseIcon className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {roomToDelete && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-room-title"
          onClick={closeDeleteModal}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#04060c]/75 p-4 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-panel-in w-full max-w-md rounded-2xl border border-white/10 bg-[#101420] p-5 shadow-2xl"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-rose-400/25 bg-rose-500/15 text-rose-300">
                <TrashIcon className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 id="delete-room-title" className="text-base font-semibold text-white">
                  Delete #{roomToDelete.name}?
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                  This will permanently delete this public room along with all chats inside it for
                  every member. This action cannot be undone.
                </p>
              </div>
            </div>

            {deleteError && (
              <div className="mt-4 flex items-center gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                <AlertIcon className="h-4 w-4 shrink-0 text-rose-300" />
                <span>{deleteError}</span>
              </div>
            )}

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={closeDeleteModal}
                disabled={deletingRoom}
                className="rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:bg-white/[0.08] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteRoom}
                disabled={deletingRoom}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white shadow-md shadow-rose-950/50 transition hover:bg-rose-500 disabled:opacity-50"
              >
                <TrashIcon className="h-3.5 w-3.5" />
                {deletingRoom ? 'Deleting...' : 'Delete room'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
