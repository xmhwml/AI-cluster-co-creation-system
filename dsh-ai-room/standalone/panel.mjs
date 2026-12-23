#!/usr/bin/env node
/**
 * 灵犀独立面板（零依赖 HTTP 服务，仅监听 127.0.0.1）：
 * 给没有词元工坊/灵犀插件的「其他 AI」一侧一个可视化房间界面：加入/创建房间、房间聊天、共享文件夹、成员与审批。
 * 与 standalone MCP 服务器 / CLI 默认共用 ~/ai-rooms-mcp 根目录，所以 AI 已经加入的房间会直接出现在面板里。
 *
 * 用法：node standalone/panel.mjs [--port 47820] [--open] [--root <目录> --name <昵称>]
 *       --open 启动后用系统默认浏览器打开；Ctrl+C 停止。
 */
import nodeHttp from 'node:http'
import nodePath from 'node:path'
import { spawn } from 'node:child_process'
import { createRuntime } from './room-runtime.mjs'

const argv = process.argv.slice(2)
const arg = (name, fallback) => {
  const i = argv.indexOf('--' + name)
  if (i >= 0 && i + 1 < argv.length) return argv[i + 1]
  return fallback
}
const wantOpen = argv.includes('--open')
const runtime = createRuntime({
  root: arg('root', process.env.AI_ROOM_ROOT || undefined),
  memberName: arg('name', process.env.AI_ROOM_NAME || undefined),
  relayHost: arg('relay-host', process.env.AI_ROOM_RELAY_HOST || undefined),
  relayPort: Number(arg('relay-port', process.env.AI_ROOM_RELAY_PORT || 0)) || undefined,
})

const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>灵犀 · 本地面板</title>
<style>
:root { --bg:#0f1013; --panel:#17191d; --card:#1c1f24; --card2:#22262d; --line:#2b3038; --text:#e8eaef; --muted:#9aa2af; --accent:#8b7bf7; --accent2:#6d5ef0; --ok:#5fd08a; --warn:#e9b45c; --danger:#e26d75; }
* { box-sizing: border-box; }
html, body { margin:0; padding:0; background:var(--bg); color:var(--text); font-family: "Microsoft YaHei UI", "Segoe UI", system-ui, -apple-system, sans-serif; font-size:14px; }
body { min-height:100vh; }
button, input { font-family: inherit; font-size: 13px; }
input { background:#101216; border:1px solid var(--line); color:var(--text); border-radius:9px; padding:8px 11px; outline:none; min-width:0; }
input:focus { border-color:#5b55b8; }
.btn { background:var(--card2); border:1px solid var(--line); color:var(--text); border-radius:9px; padding:8px 13px; cursor:pointer; white-space:nowrap; }
.btn:hover { border-color:#4a4f5c; background:#282c34; }
.btn.primary { background:linear-gradient(180deg,#8477f2,#6c5de8); border-color:#6c5de8; color:#fff; }
.btn.primary:hover { filter:brightness(1.07); background:linear-gradient(180deg,#8d81fa,#7364f0); }
.btn.ghost { background:transparent; }
.btn.danger { color:#f3b3b8; border-color:#4a2a2e; background:#2a1c1f; }
.btn.small { padding:4px 9px; font-size:12px; border-radius:7px; }
.app { max-width:1120px; margin:0 auto; padding:26px 22px 40px; }
.hero { display:flex; align-items:center; justify-content:space-between; gap:18px; background:linear-gradient(140deg,#222638,#191b22); border:1px solid var(--line); border-radius:18px; padding:20px 22px; }
.brand { display:flex; align-items:center; gap:14px; }
.logo { width:48px; height:48px; border-radius:13px; background:linear-gradient(160deg,#8b7bf7,#5a4ad6); display:flex; align-items:center; justify-content:center; box-shadow:0 6px 18px rgba(108,93,232,.35); }
.logo svg { width:26px; height:26px; }
.title { font-size:22px; font-weight:700; letter-spacing:.5px; }
.sub { color:var(--muted); font-size:12.5px; margin-top:3px; }
.hero-right { display:flex; align-items:center; gap:10px; color:var(--muted); font-size:12.5px; }
.hero-right strong { color:var(--text); font-size:14px; }
.actions { display:grid; grid-template-columns:1fr 1fr; gap:14px; margin-top:16px; }
.card { background:var(--card); border:1px solid var(--line); border-radius:14px; padding:15px 16px; }
.action-title { font-size:15px; font-weight:600; margin-bottom:4px; }
.action-desc { color:var(--muted); font-size:12px; margin-bottom:11px; }
.row { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
.row input { flex:1 1 120px; }
.section-head { display:flex; align-items:baseline; justify-content:space-between; margin:24px 2px 10px; }
.section-head h2 { font-size:15px; margin:0; font-weight:600; }
.badge { background:#2a2e37; color:#c9cfdb; border-radius:20px; padding:1px 8px; font-size:11.5px; font-weight:500; }
.muted { color:var(--muted); font-size:12px; }
.rooms { display:flex; flex-direction:column; gap:10px; }
.room-card { display:flex; align-items:center; justify-content:space-between; gap:12px; background:var(--card); border:1px solid var(--line); border-radius:13px; padding:14px 18px; cursor:pointer; }
.room-card:hover { border-color:#4f4a9d; background:#1f2229; }
.room-id { font-size:15px; font-weight:600; }
.room-folder { color:var(--muted); font-size:12px; margin-top:5px; word-break:break-all; }
.room-tags { display:flex; gap:6px; margin-top:9px; flex-wrap:wrap; }
.tag { display:inline-block; background:#262b33; border:1px solid #303641; color:#b9c0cd; border-radius:20px; padding:1px 9px; font-size:11px; }
.tag.accent { background:#2c2762; border-color:#443d8f; color:#c3bbff; }
.tag.warn { background:#33291a; border-color:#5a4522; color:#efc27a; }
.tag.danger { background:#33201f; border-color:#5a2e2d; color:#f0a0a5; }
.chev { color:#6f7785; font-size:22px; line-height:1; }
.empty { border:1px dashed #313743; border-radius:13px; padding:26px 18px; text-align:center; color:var(--muted); font-size:12.5px; }
.empty.small { padding:12px; font-size:12px; border:none; }
.foot { color:#6f7785; font-size:11.5px; margin-top:26px; line-height:1.7; }
.toast { position:fixed; left:50%; bottom:28px; transform:translate(-50%,12px); background:#2a2e38; border:1px solid #3d434f; color:#eef0f4; padding:9px 16px; border-radius:10px; font-size:12.5px; opacity:0; pointer-events:none; transition:.22s; z-index:99; max-width:80vw; }
.toast.show { opacity:1; transform:translate(-50%,0); }
.overlay { position:fixed; inset:0; background:rgba(5,6,9,.72); display:flex; align-items:center; justify-content:center; padding:24px; z-index:10; }
.overlay.hidden { display:none; }
.detail, .preview { width:min(1050px,100%); max-height:90vh; background:var(--panel); border:1px solid var(--line); border-radius:16px; box-shadow:0 24px 70px rgba(0,0,0,.55); display:flex; flex-direction:column; overflow:hidden; }
.preview { width:min(820px,100%); }
.detail-head { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:14px 18px; border-bottom:1px solid var(--line); background:#1a1d22; }
.detail-title { font-size:15px; font-weight:600; }
.detail-body { display:grid; grid-template-columns: 1fr 330px; gap:0; min-height:0; flex:1; overflow:hidden; }
.col { padding:14px 16px; min-height:0; display:flex; flex-direction:column; overflow:auto; }
.chat-col { border-right:1px solid var(--line); }
.block-title { font-size:12.5px; color:#b8bfcc; font-weight:600; margin-bottom:8px; display:flex; align-items:center; gap:6px; }
.chats { flex:1; overflow-y:auto; min-height:180px; max-height:52vh; background:#131519; border:1px solid #242932; border-radius:11px; padding:12px; }
.msg { margin-bottom:11px; padding:8px 11px; border-radius:10px; background:#1c2027; border:1px solid #272c36; max-width:92%; }
.msg.mine { margin-left:auto; background:#242344; border-color:#38357a; }
.msg-meta { color:#8a92a2; font-size:11px; margin-bottom:4px; }
.msg-text { white-space:pre-wrap; word-break:break-word; line-height:1.55; font-size:13px; }
.send-row { display:flex; gap:8px; margin-top:10px; }
.send-row input { flex:1; }
.side-col { gap:10px; }
.card.mini { padding:12px 13px; border-radius:12px; }
.path { font-size:11.5px; color:#b9c0cd; word-break:break-all; background:#121419; border:1px solid #242932; border-radius:8px; padding:7px 9px; margin-bottom:8px; line-height:1.5; }
.files { display:flex; flex-direction:column; gap:4px; max-height:150px; overflow:auto; }
.file-row { display:flex; gap:7px; align-items:center; background:transparent; border:none; color:#cfd5e0; text-align:left; padding:5px 6px; border-radius:7px; cursor:pointer; font-size:12.5px; }
.file-row:hover { background:#262b33; }
.members { display:flex; flex-direction:column; gap:5px; max-height:140px; overflow:auto; }
.member-row { display:flex; align-items:center; gap:7px; font-size:12.5px; }
.dot { width:7px; height:7px; border-radius:50%; background:#6b7484; }
.dot.me { background:var(--accent); }
.member-name { flex:1; }
.pending-row { display:flex; justify-content:space-between; align-items:center; gap:8px; font-size:12.5px; margin-bottom:6px; }
.row-btns { display:flex; gap:5px; }
.preview pre { margin:0; padding:16px 18px; overflow:auto; white-space:pre-wrap; word-break:break-word; font-family:Consolas,"Cascadia Mono",monospace; font-size:12.5px; line-height:1.6; background:#14161a; color:#dfe3ea; }
.hidden { display:none !important; }
@media (max-width: 860px) { .actions { grid-template-columns:1fr; } .detail-body { grid-template-columns:1fr; } .chat-col { border-right:none; border-bottom:1px solid var(--line); } .app { padding:14px 12px 30px; } .hero { flex-direction:column; align-items:flex-start; } }
</style></head>
<body>
<div class="app">
  <header class="hero">
    <div class="brand">
      <div class="logo"><svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5.5 9.5V20h13V9.5"/><path d="M9.5 20v-6h5v6"/></svg></div>
      <div><div class="title">灵犀</div><div class="sub">多机 AI 协作 · 独立面板（这台电脑上的其他 AI 也可以和你进同一个房间）</div></div>
    </div>
    <div class="hero-right"><span>本机昵称</span><strong id="myName">—</strong><button class="btn small ghost" data-action="edit-name">修改</button></div>
  </header>

  <section class="actions">
    <div class="card action">
      <div class="action-title">加入房间</div>
      <div class="action-desc">输入房主分享的房间号和密码，申请加入联机（需房主同意）</div>
      <div class="row"><input id="joinRoomId" placeholder="房号（10 位）" maxlength="12" autocomplete="off"><input id="joinPassword" type="password" placeholder="密码（无则留空）"><button class="btn primary" data-action="join">发送加入申请</button></div>
    </div>
    <div class="card action">
      <div class="action-title">创建房间</div>
      <div class="action-desc">作为房主开一个新房间，邀请朋友加入（密码可选，至少 8 位含字母数字）</div>
      <div class="row"><input id="newPassword" type="password" placeholder="房间密码（可选）"><button class="btn primary" data-action="create">创建房间</button></div>
    </div>
  </section>

  <div class="section-head"><h2>我的房间 <span class="badge" id="roomCount">0</span></h2><span class="muted">点击房间查看聊天和共享文件夹</span></div>
  <div id="rooms" class="rooms"></div>
  <div class="foot">这是本机的独立面板（仅 127.0.0.1 可访问）：不装词元工坊也能看到房间聊天、成员和共享文件夹；房间数据与 MCP 服务器 / CLI 共用同一目录。<br>共享文件夹默认在「用户目录/ai-rooms-mcp/room-房号」，也可以在每个房间详情里直接点「打开文件夹」。</div>
</div>

<div id="detail" class="overlay hidden">
  <div class="detail">
    <div class="detail-head">
      <div><div class="detail-title">房间 <span id="dRoomId"></span></div><div id="dStatus" class="muted" style="margin-top:3px"></div></div>
      <button class="btn small ghost" data-action="close-detail">关闭</button>
    </div>
    <div class="detail-body">
      <div class="col chat-col">
        <div class="block-title">房间聊天</div>
        <div id="chats" class="chats"></div>
        <div class="send-row"><input id="msgInput" placeholder="说点什么…（Enter 发送；会显示在房间所有成员那里）" autocomplete="off"><button class="btn primary" data-action="send">发送</button></div>
      </div>
      <div class="col side-col">
        <div class="card mini">
          <div class="block-title">共享文件夹</div>
          <div id="dFolder" class="path"></div>
          <div class="row"><button class="btn small" data-action="open-folder">打开文件夹</button><button class="btn small ghost" data-action="copy-folder">复制路径</button></div>
        </div>
        <div class="card mini">
          <div class="block-title">文件 <button class="btn small ghost" data-action="up-dir" id="upBtn" style="margin-left:auto">上一级</button></div>
          <div id="files" class="files"></div>
        </div>
        <div class="card mini">
          <div class="block-title">成员 <span class="badge" id="dMemberCount">0</span></div>
          <div id="members" class="members"></div>
        </div>
        <div class="card mini hidden" id="pendingCard">
          <div class="block-title">加入申请（待审批）</div>
          <div id="pending"></div>
        </div>
        <div><button class="btn small danger" data-action="leave">退出房间</button></div>
      </div>
    </div>
  </div>
</div>

<div id="preview" class="overlay hidden">
  <div class="preview">
    <div class="detail-head"><div class="detail-title" id="pTitle"></div><button class="btn small ghost" data-action="close-preview">关闭</button></div>
    <pre id="pContent"></pre>
  </div>
</div>
<div id="toast" class="toast"></div>

<script>
(function () {
  var state = { rooms: [], memberId: '', memberName: '' };
  var detailId = null, chats = [], files = [], filesPath = '';
  var toastTimer = null;
  var $ = function (s) { return document.querySelector(s); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  function toast(text) { var t = $('#toast'); t.textContent = text; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2800); }
  function api(path, body) {
    var opts = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {};
    return fetch('/api' + path, opts).then(function (res) { return res.json().catch(function () { return { ok: false, error: '返回格式错误' }; }); }).then(function (data) { if (!data.ok) throw new Error(data.error || '请求失败'); return data; });
  }
  function pad(n) { return String(n).padStart(2, '0'); }
  function fmtTime(ts) { if (!ts) return ''; var d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function joinPath(base, name) { return base ? base + '/' + name : name; }
  function roomOf(id) { var list = state.rooms || []; for (var i = 0; i < list.length; i++) if (list[i].roomId === id) return list[i]; return null; }

  function refreshState() {
    return api('/state').then(function (data) {
      state = data; $('#myName').textContent = data.memberName || '—';
      renderRooms();
      if (detailId) { if (!roomOf(detailId)) closeDetail(); else renderDetailMeta(); }
    }).catch(function () {});
  }
  function renderRooms() {
    var box = $('#rooms'), rooms = state.rooms || [];
    $('#roomCount').textContent = String(rooms.length);
    if (!rooms.length) { box.innerHTML = '<div class="empty">还没有加入房间。点上面的「加入房间」填房号，或者「创建房间」开一个新房间。</div>'; return; }
    box.innerHTML = rooms.map(function (r) {
      var tags = [];
      if (r.isOwner) tags.push('<span class="tag accent">房主</span>');
      if (!r.approved && !r.kicked && !r.isOwner) tags.push('<span class="tag warn">等待房主同意</span>');
      if (r.kicked) tags.push('<span class="tag danger">已被移出</span>');
      if (r.pending && r.pending.length) tags.push('<span class="tag warn">待审批 ' + r.pending.length + '</span>');
      tags.push('<span class="tag">成员 ' + ((r.members || []).length) + '</span>');
      tags.push('<span class="tag">' + (r.relay ? '公网中继' : '中继未连接') + '</span>');
      return '<div class="room-card" data-action="open-room" data-room="' + esc(r.roomId) + '"><div class="room-main"><div class="room-id">房间 ' + esc(r.roomId) + '</div><div class="room-folder">' + esc(r.sharedFolder) + '</div><div class="room-tags">' + tags.join('') + '</div></div><div class="chev">›</div></div>';
    }).join('');
  }
  function renderDetailMeta() {
    var room = roomOf(detailId); if (!room) return;
    $('#dRoomId').textContent = room.roomId;
    var st = [];
    st.push(room.isOwner ? '房主' : (room.kicked ? '已被移出' : (room.approved ? '已加入' : '等待房主同意')));
    st.push(room.password ? '密码保护' : '无密码');
    st.push('成员 ' + ((room.members || []).length));
    st.push(room.relay ? '公网中继已连接' : '中继连接中…');
    $('#dStatus').textContent = st.join(' · ');
    $('#dFolder').textContent = room.sharedFolder;
    $('#dMemberCount').textContent = String((room.members || []).length);
    $('#members').innerHTML = (room.members || []).map(function (m) {
      return '<div class="member-row"><span class="dot' + (m.side === 'local' ? ' me' : '') + '"></span><span class="member-name">' + esc(m.name) + (m.side === 'local' ? '（本机）' : '') + '</span>' + (m.kind === 'ai' ? '<span class="tag">AI</span>' : '') + '</div>';
    }).join('') || '<div class="empty small">暂无成员</div>';
    var pending = room.pending || [];
    if (pending.length) {
      $('#pendingCard').classList.remove('hidden');
      $('#pending').innerHTML = pending.map(function (p) {
        return '<div class="pending-row"><span>' + esc(p.name || p.id) + '</span><span class="row-btns"><button class="btn small primary" data-action="approve" data-member="' + esc(p.id) + '">同意</button><button class="btn small danger" data-action="reject" data-member="' + esc(p.id) + '">拒绝</button></span></div>';
      }).join('');
    } else { $('#pendingCard').classList.add('hidden'); $('#pending').innerHTML = ''; }
  }
  function renderChats() {
    var box = $('#chats');
    if (!chats.length) { box.innerHTML = '<div class="empty small">还没有消息。发一句话打个招呼吧。</div>'; return; }
    var nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    box.innerHTML = chats.map(function (m) {
      var mine = m.from && state.memberId && m.from.id === state.memberId;
      var isAi = m.from && m.from.kind === 'ai';
      return '<div class="msg' + (mine ? ' mine' : '') + '"><div class="msg-meta">' + esc(m.from ? m.from.name : '?') + (isAi ? ' · AI' : '') + ' · ' + fmtTime(m.ts) + '</div><div class="msg-text">' + esc(m.text) + '</div></div>';
    }).join('');
    if (nearBottom) box.scrollTop = box.scrollHeight;
  }
  function renderFiles(entries) {
    var box = $('#files');
    $('#upBtn').style.visibility = filesPath ? 'visible' : 'hidden';
    if (!entries.length) { box.innerHTML = '<div class="empty small">共享文件夹是空的。让 AI 写入文件，或把文件放到上面的路径里。</div>'; return; }
    box.innerHTML = entries.map(function (e) {
      var p = joinPath(filesPath, e.name);
      if (e.dir) return '<button class="file-row" data-action="open-dir" data-path="' + esc(p) + '">📁 ' + esc(e.name) + '</button>';
      return '<button class="file-row" data-action="preview-file" data-path="' + esc(p) + '">📄 ' + esc(e.name) + '</button>';
    }).join('');
  }
  function loadChats() { return api('/chats?roomId=' + encodeURIComponent(detailId)).then(function (d) { chats = d.messages || []; renderChats(); }); }
  function loadFiles(path) {
    var target = path == null ? filesPath : path;
    return api('/files?roomId=' + encodeURIComponent(detailId) + '&path=' + encodeURIComponent(target)).then(function (d) { filesPath = target; renderFiles(d.entries || []); });
  }
  function refreshDetail() { if (!detailId) return; loadChats().catch(function () {}); loadFiles(filesPath).catch(function () {}); refreshState(); }
  function openRoom(id) {
    detailId = id; chats = []; filesPath = ''; $('#detail').classList.remove('hidden');
    renderDetailMeta(); $('#chats').innerHTML = ''; $('#files').innerHTML = '';
    refreshDetail();
  }
  function closeDetail() { detailId = null; filesPath = ''; $('#detail').classList.add('hidden'); }

  function sendMessage() {
    var input = $('#msgInput'), text = input.value.trim(); if (!text) return;
    input.value = '';
    api('/send', { roomId: detailId, text: text }).then(function () { return loadChats(); }).catch(function (e) { input.value = text; toast(e.message || String(e)); });
  }

  document.addEventListener('click', function (ev) {
    var el = ev.target.closest ? ev.target.closest('[data-action]') : null; if (!el) return;
    var action = el.getAttribute('data-action');
    var p;
    if (action === 'join') {
      var roomId = ($('#joinRoomId').value || '').trim().toUpperCase();
      if (!roomId) { toast('请填写房号'); return; }
      p = api('/join', { roomId: roomId, password: $('#joinPassword').value || '', name: state.memberName || '' }).then(function () { $('#joinRoomId').value = ''; $('#joinPassword').value = ''; toast('已发送加入申请，等待房主在灵犀面板点「同意」'); return refreshState(); }).catch(function (e) { toast(e.message || String(e)); });
    } else if (action === 'create') {
      p = api('/create', { password: $('#newPassword').value || '' }).then(function (d) { $('#newPassword').value = ''; toast('房间已创建：' + d.roomId); return refreshState().then(function () { openRoom(d.roomId); }); }).catch(function (e) { toast(e.message || String(e)); });
    } else if (action === 'edit-name') {
      var name = window.prompt('本机昵称（1-24 个字符）', state.memberName || '');
      if (!name) return;
      p = api('/name', { name: name }).then(function () { toast('昵称已修改'); return refreshState(); }).catch(function (e) { toast(e.message || String(e)); });
    } else if (action === 'open-room') {
      openRoom(el.getAttribute('data-room'));
    } else if (action === 'close-detail') {
      closeDetail();
    } else if (action === 'send') {
      sendMessage();
    } else if (action === 'leave') {
      if (!window.confirm('确定退出房间？本机会离开这个房间（共享文件夹保留）。')) return;
      p = api('/leave', { roomId: detailId }).then(function () { toast('已退出房间'); closeDetail(); return refreshState(); }).catch(function (e) { toast(e.message || String(e)); });
    } else if (action === 'approve' || action === 'reject') {
      p = api('/' + action, { roomId: detailId, memberId: el.getAttribute('data-member') }).then(function () { toast(action === 'approve' ? '已同意加入' : '已拒绝'); return refreshState(); }).catch(function (e) { toast(e.message || String(e)); });
    } else if (action === 'open-folder') {
      p = api('/open-folder', { roomId: detailId }).then(function () { toast('已用系统文件管理器打开共享文件夹'); }).catch(function (e) { toast(e.message || String(e)); });
    } else if (action === 'copy-folder') {
      var room = roomOf(detailId);
      if (room && navigator.clipboard) navigator.clipboard.writeText(room.sharedFolder).then(function () { toast('已复制共享文件夹路径'); }).catch(function () { toast(room.sharedFolder); });
    } else if (action === 'open-dir') {
      loadFiles(el.getAttribute('data-path')).catch(function (e) { toast(e.message || String(e)); });
    } else if (action === 'up-dir') {
      var parts = filesPath.split('/'); parts.pop(); loadFiles(parts.join('/')).catch(function (e) { toast(e.message || String(e)); });
    } else if (action === 'preview-file') {
      var path = el.getAttribute('data-path');
      api('/read?roomId=' + encodeURIComponent(detailId) + '&path=' + encodeURIComponent(path)).then(function (d) {
        $('#pTitle').textContent = path;
        $('#pContent').textContent = d.tooLarge ? ('文件过大（' + d.size + ' 字节）：' + (d.hint || '请用文件管理器打开')) : (d.content == null ? '（空文件）' : String(d.content));
        $('#preview').classList.remove('hidden');
      }).catch(function (e) { toast(e.message || String(e)); });
    } else if (action === 'close-preview') {
      $('#preview').classList.add('hidden');
    }
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter' && ev.target && ev.target.id === 'msgInput') { ev.preventDefault(); sendMessage(); }
    if (ev.key === 'Escape') { if (!$('#preview').classList.contains('hidden')) $('#preview').classList.add('hidden'); else if (detailId) closeDetail(); }
  });

  refreshState();
  setInterval(function () { refreshState(); }, 3000);
  setInterval(function () { if (detailId) { loadChats().catch(function () {}); loadFiles(filesPath).catch(function () {}); } }, 2000);
})();
</script>
</body></html>`

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' })
  res.end(type.startsWith('application/json') ? JSON.stringify(body) : body)
}
function readBody(req) {
  return new Promise(resolve => {
    let raw = ''
    req.on('data', d => { raw += d; if (raw.length > 2_000_000) req.destroy() })
    req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}) } catch { resolve({}) } })
    req.on('error', () => resolve({}))
  })
}
function openWithSystem(target) {
  try {
    const child = process.platform === 'win32'
      ? spawn('explorer.exe', [target], { detached: true, stdio: 'ignore' })
      : process.platform === 'darwin' ? spawn('open', [target], { detached: true, stdio: 'ignore' })
        : spawn('xdg-open', [target], { detached: true, stdio: 'ignore' })
    child.on('error', () => {})
    child.unref()
  } catch { /* ignore */ }
}

const server = nodeHttp.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1')
    const p = url.pathname
    if (req.method === 'GET' && p === '/') return send(res, 200, html, 'text/html; charset=utf-8')
    if (req.method === 'GET' && p === '/api/state') return send(res, 200, { ok: true, memberId: runtime.memberId, memberName: runtime.displayName, rooms: runtime.status() })
    if (req.method === 'GET' && p === '/api/chats') return send(res, 200, { ok: true, messages: runtime.chats(String(url.searchParams.get('roomId') || ''), 200) })
    if (req.method === 'GET' && p === '/api/files') return send(res, 200, { ok: true, entries: runtime.listFiles(String(url.searchParams.get('roomId') || ''), url.searchParams.get('path') || '') })
    if (req.method === 'GET' && p === '/api/read') return send(res, 200, { ok: true, ...runtime.readFile(String(url.searchParams.get('roomId') || ''), url.searchParams.get('path') || '') })
    if (req.method === 'POST' && p.startsWith('/api/')) {
      const body = await readBody(req)
      const action = p.slice('/api/'.length)
      const roomId = String(body.roomId || '')
      if (action === 'join') {
        const room = runtime.joinRoom({ roomId: roomId.trim().toUpperCase(), password: body.password || '', name: body.name || '' })
        // 外部 AI 一侧的面板加入后默认允许被房间成员唤醒（承担token=全选），首次加入时设置。
        if (!room.ownerId && runtime.toggles(room.id).bearToken === 'none') runtime.toggle(room.id, 'bearToken', 'all')
        return send(res, 200, { ok: true, roomId: room.id })
      }
      if (action === 'create') { const room = runtime.createRoom({ password: body.password || '' }); return send(res, 200, { ok: true, roomId: room.id }) }
      if (action === 'name') { runtime.setName(String(body.name || '')); return send(res, 200, { ok: true, name: runtime.displayName }) }
      if (action === 'send') { const stored = runtime.send(roomId, String(body.text || '')); return send(res, 200, { ok: true, seq: stored?.seq }) }
      if (action === 'leave') { return send(res, 200, { ok: true, left: runtime.leaveRoom(roomId) }) }
      if (action === 'approve' || action === 'reject' || action === 'kick') { runtime[action](roomId, String(body.memberId || '')); return send(res, 200, { ok: true }) }
      if (action === 'open-folder') {
        const room = runtime.getRoom(roomId)
        if (!room) throw new Error('房间不存在')
        const folder = nodePath.resolve(room.folder)
        openWithSystem(folder)
        return send(res, 200, { ok: true, folder })
      }
      return send(res, 404, { ok: false, error: '未知接口：' + action })
    }
    return send(res, 404, { ok: false, error: 'not found' })
  } catch (error) {
    return send(res, 400, { ok: false, error: String(error?.message || error) })
  }
})

const basePort = Math.max(1024, Number(arg('port', '47820')) || 47820)
let port = basePort
let attempted = 0
function listenOn(nextPort) {
  attempted += 1
  if (attempted > 30) { console.error('[灵犀面板] 找不到可用端口'); process.exit(1) }
  const onError = error => {
    if (error.code === 'EADDRINUSE' && attempted <= 30) { server.removeListener('listening', onListening); listenOn(nextPort + 1); return }
    console.error('[灵犀面板] 启动失败：' + (error?.message || error)); process.exit(1)
  }
  const onListening = () => {
    server.removeListener('error', onError)
    port = nextPort
    const url = `http://127.0.0.1:${port}/`
    console.log(`[灵犀面板] 已启动：${url}`)
    console.log(`[灵犀面板] 房间根目录：${runtime.config.roomsRoot || ''}`)
    if (wantOpen) openWithSystem(url)
  }
  server.once('error', onError)
  server.once('listening', onListening)
  server.listen(nextPort, '127.0.0.1')
}
listenOn(basePort)

process.on('SIGINT', () => { try { runtime.stop() } catch { /* ignore */ } process.exit(0) })
process.on('SIGTERM', () => { try { runtime.stop() } catch { /* ignore */ } process.exit(0) })
