const SUPABASE_URL = 'https://grhsiagkcwkuepbrkddk.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_-EaPGxdylUzRAiQ8rfUYGw_mPaqg1UI';
const client = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

let currentUser = localStorage.getItem('chat_username');
let currentChatType = null;
let selectedUser = null;
let selectedFile = null;
let activeSubscription = null;

let mediaRecorder;
let audioChunks = [];
let isRecording = false;
let heartbeatInterval = null;

window.onload = () => {
    if (currentUser) {
        document.getElementById('auth-modal').style.display = 'none';
        document.getElementById('my-name').innerText = currentUser;
        document.getElementById('my-avatar').innerText = currentUser.charAt(0).toUpperCase();
        registerAndLoadUsers();
        selectGroupChat();
        startHeartbeat();
    }
};

async function login() {
    const name = document.getElementById('username-input').value.trim();
    if (!name) return alert('Ismingizni kiriting!');
    
    currentUser = name;
    localStorage.setItem('chat_username', name);

    await client.from('profiles').upsert({ 
        username: name, 
        last_seen: new Date() 
    }, { onConflict: 'username' });

    document.getElementById('auth-modal').style.display = 'none';
    document.getElementById('my-name').innerText = currentUser;
    document.getElementById('my-avatar').innerText = currentUser.charAt(0).toUpperCase();
    registerAndLoadUsers();
    selectGroupChat();
    startHeartbeat();
}

function logout() {
    localStorage.removeItem('chat_username');
    location.reload();
}

function startHeartbeat() {
    // Har 10 soniyada foydalanuvchining onlayn vaqtini yangilab turish
    if (heartbeatInterval) clearInterval(heartbeatInterval);
    heartbeatInterval = setInterval(async () => {
        if (currentUser) {
            await client.from('profiles').upsert({ 
                username: currentUser, 
                last_seen: new Date() 
            }, { onConflict: 'username' });
        }
    }, 10000);
}

async function registerAndLoadUsers() {
    await client.from('profiles').upsert({ username: currentUser, last_seen: new Date() }, { onConflict: 'username' });
    loadUsers();
    subscribeUsers();
}

async function loadUsers() {
    const { data, error } = await client.from('profiles').select('*');
    if (error) return;

    const list = document.getElementById('users-list');
    list.innerHTML = '';

    data.forEach(user => {
        if (user.username === currentUser) return;

        // Oxirgi ko'ringan vaqtini hisoblash
        const lastSeenDate = user.last_seen ? new Date(user.last_seen) : null;
        const now = new Date();
        const diffSeconds = lastSeenDate ? Math.floor((now - lastSeenDate) / 1000) : 9999;
        
        let statusText = 'oxirgi marta yaqinda';
        let statusClass = 'text-slate-400';

        if (diffSeconds < 30) {
            statusText = 'online';
            statusClass = 'text-emerald-400';
        } else if (diffSeconds < 60) {
            statusText = '1 daqiqa oldin';
        } else if (diffSeconds < 3600) {
            statusText = `${Math.floor(diffSeconds / 60)} daqiqa oldin`;
        } else {
            statusText = `${Math.floor(diffSeconds / 3600)} soat oldin`;
        }

        const div = document.createElement('div');
        div.className = `p-3 flex items-center space-x-3 cursor-pointer hover:bg-slate-700/50 transition ${selectedUser === user.username && currentChatType === 'private' ? 'bg-slate-700' : ''}`;
        div.onclick = () => selectPrivateChat(user.username, statusText === 'online');
        div.innerHTML = `
            <div class="w-10 h-10 rounded-full bg-slate-700 flex items-center justify-center font-bold text-blue-400">${user.username.charAt(0).toUpperCase()}</div>
            <div>
                <div class="font-bold text-sm">${user.username}</div>
                <div class="text-xs ${statusClass}" id="status-${user.username}">${statusText}</div>
            </div>
        `;
        list.appendChild(div);
    });
}

function subscribeUsers() {
    client.channel('public:profiles')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () => {
            loadUsers();
        })
        .subscribe();
}

function selectGroupChat() {
    currentChatType = 'group';
    selectedUser = null;
    
    document.getElementById('group-tab').className = "p-3.5 flex items-center space-x-3 cursor-pointer transition border-b border-slate-700/50 bg-slate-700";
    
    document.getElementById('chat-header').innerHTML = `
        <div class="flex items-center space-x-3">
            <div class="w-9 h-9 rounded-full bg-emerald-600 flex items-center justify-center font-bold text-white">👥</div>
            <div>
                <h3 class="font-bold text-sm">Umumiy Guruh</h3>
                <span class="text-xs text-emerald-400">hamma uchun ochiq</span>
            </div>
        </div>
    `;
    document.getElementById('input-area').style.display = 'block';
    
    if (activeSubscription) client.removeChannel(activeSubscription);
    loadGroupMessages();
    subscribeGroupMessages();
}

function selectPrivateChat(username, isOnline) {
    currentChatType = 'private';
    selectedUser = username;
    
    document.getElementById('group-tab').className = "p-3.5 flex items-center space-x-3 cursor-pointer hover:bg-slate-700/50 transition border-b border-slate-700/50 bg-slate-800/30";

    const statusStr = isOnline ? '<span class="text-xs text-emerald-400">online</span>' : '<span class="text-xs text-slate-400">shaxsiy chat</span>';

    document.getElementById('chat-header').innerHTML = `
        <div class="flex items-center space-x-3">
            <div class="w-9 h-9 rounded-full bg-slate-700 flex items-center justify-center font-bold text-blue-400">${username.charAt(0).toUpperCase()}</div>
            <div>
                <h3 class="font-bold text-sm">${username}</h3>
                ${statusStr}
            </div>
        </div>
    `;
    document.getElementById('input-area').style.display = 'block';

    if (activeSubscription) client.removeChannel(activeSubscription);
    loadPrivateMessages();
    subscribePrivateMessages();
    markMessagesAsRead(username);
}

async function markMessagesAsRead(senderName) {
    await client.from('private_messages')
        .update({ read: true })
        .eq('sender', senderName)
        .eq('receiver', currentUser)
        .eq('read', false);
}

function handleFileSelect(event) {
    selectedFile = event.target.files[0];
    const preview = document.getElementById('file-preview');
    if (selectedFile) {
        preview.innerText = `Tanlangan fayl: ${selectedFile.name}`;
        preview.style.display = 'block';
    } else {
        preview.style.display = 'none';
    }
}

async function toggleVoiceRecording() {
    const micBtn = document.getElementById('mic-btn');
    const preview = document.getElementById('file-preview');

    if (!isRecording) {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            mediaRecorder = new MediaRecorder(stream);
            audioChunks = [];

            mediaRecorder.ondataavailable = event => {
                audioChunks.push(event.data);
            };

            mediaRecorder.onstop = async () => {
                const audioBlob = new Blob(audioChunks, { type: 'audio/webm' });
                selectedFile = new File([audioBlob], `voice_${Date.now()}.webm`, { type: 'audio/webm' });
                preview.innerText = `🎙️ Ovozli xabar tayyor. Yuborish tugmasini bosing.`;
                preview.style.display = 'block';
            };

            mediaRecorder.start();
            isRecording = true;
            micBtn.classList.add('bg-red-600', 'text-white', 'animate-pulse');
            micBtn.classList.remove('bg-slate-700', 'text-slate-300');
            preview.innerText = `🔴 Ovoz yozilmoqda... To'xtatish uchun mikrofonni yana bosing.`;
            preview.style.display = 'block';
        } catch (err) {
            alert('Mikrofondan foydalanishga ruxsat berilmadi yoki xatolik yuz berdi!');
        }
    } else {
        mediaRecorder.stop();
        isRecording = false;
        micBtn.classList.remove('bg-red-600', 'text-white', 'animate-pulse');
        micBtn.classList.add('bg-slate-700', 'text-slate-300');
    }
}

async function loadGroupMessages() {
    const { data, error } = await client
        .from('group_messages')
        .select('*')
        .order('inserted_at', { ascending: true });

    if (error) return;

    const container = document.getElementById('messages');
    container.innerHTML = '';
    data.forEach(msg => appendMessage(msg, true));
}

async function loadPrivateMessages() {
    const { data, error } = await client
        .from('private_messages')
        .select('*')
        .or(`and(sender.eq.${currentUser},receiver.eq.${selectedUser}),and(sender.eq.${selectedUser},receiver.eq.${currentUser})`)
        .order('inserted_at', { ascending: true });

    if (error) return;

    const container = document.getElementById('messages');
    container.innerHTML = '';
    data.forEach(msg => appendMessage(msg, false));
}

function appendMessage(msg, isGroup) {
    const container = document.getElementById('messages');
    const isMe = msg.sender === currentUser;

    const div = document.createElement('div');
    div.id = `msg-${msg.id}`;
    div.className = `flex flex-col max-w-[75%] ${isMe ? 'self-end items-end' : 'self-start items-start'} mb-2 group`;

    const timeStr = new Date(msg.inserted_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    let contentHtml = escapeHtml(msg.content);
    if (msg.file_url) {
        if (msg.file_type && msg.file_type.startsWith('image/')) {
            contentHtml += `<br><img src="${msg.file_url}" class="mt-2 rounded-xl max-h-48 object-cover">`;
        } else if (msg.file_type && msg.file_type.startsWith('audio/')) {
            contentHtml += `<br><audio controls src="${msg.file_url}" class="mt-2 max-w-full h-10"></audio>`;
        } else {
            contentHtml += `<br><a href="${msg.file_url}" target="_blank" class="text-blue-300 underline text-xs mt-1 block">📎 Faylni yuklab olish</a>`;
        }
    }

    let senderNameTag = '';
    if (isGroup && !isMe) {
        senderNameTag = `<div class="text-[11px] text-blue-400 font-semibold px-1 mb-0.5">${msg.sender}</div>`;
    }

    let actionButtons = '';
    if (isMe) {
        actionButtons = `
            <div class="hidden group-hover:flex items-center space-x-2 mt-1 text-[11px] text-slate-400 px-1">
                <button onclick="editMessage(${msg.id}, ${isGroup})" class="hover:text-blue-400">Tahrirlash</button>
                <span>•</span>
                <button onclick="deleteMessage(${msg.id}, ${isGroup})" class="hover:text-red-400">O'chirish</button>
            </div>
        `;
    }

    let editedTag = msg.edited ? `<span class="text-[10px] text-slate-400 ml-1">(tahrirlangan)</span>` : '';
    let readStatus = isMe ? `<span class="${msg.read ? 'text-blue-400 font-bold' : 'text-slate-500'}">✓✓</span>` : '';

    div.innerHTML = `
        ${senderNameTag}
        <div class="px-4 py-2.5 rounded-2xl text-sm ${isMe ? 'bg-blue-600 text-white rounded-br-none' : 'bg-slate-800 text-slate-100 border border-slate-700 rounded-bl-none'} shadow relative">
            <span id="content-${msg.id}">${contentHtml}</span> ${editedTag}
        </div>
        <div class="flex items-center space-x-1 text-[10px] text-slate-400 px-1 mt-0.5">
            <span>${timeStr}</span>
            ${readStatus}
        </div>
        ${actionButtons}
    `;
    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
}

async function deleteMessage(id, isGroup) {
    if (!confirm("Xabarni o'chirmoqchimisiz?")) return;
    const tableName = isGroup ? 'group_messages' : 'private_messages';
    const { error } = await client.from(tableName).delete().eq('id', id);
    if (!error) {
        const el = document.getElementById(`msg-${id}`);
        if (el) el.remove();
    }
}

async function editMessage(id, isGroup) {
    const newText = prompt("Xabarni tahrirlang:");
    if (newText === null || newText.trim() === "") return;
    
    const tableName = isGroup ? 'group_messages' : 'private_messages';
    const { error } = await client.from(tableName).update({ content: newText, edited: true }).eq('id', id);
    if (!error) {
        if (isGroup) loadGroupMessages();
        else loadPrivateMessages();
    }
}

function subscribeGroupMessages() {
    activeSubscription = client.channel('public:group_messages')
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'group_messages' }, payload => {
            if (currentChatType === 'group') appendMessage(payload.new, true);
        })
        .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'group_messages' }, payload => {
            const el = document.getElementById(`msg-${payload.old.id}`);
            if (el) el.remove();
        })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'group_messages' }, () => {
            if (currentChatType === 'group') loadGroupMessages();
        })
        .subscribe();
}

function subscribePrivateMessages() {
    activeSubscription = client.channel('public:private_messages')
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'private_messages' }, payload => {
            const msg = payload.new;
            if (currentChatType === 'private' && 
                ((msg.sender === currentUser && msg.receiver === selectedUser) || 
                 (msg.sender === selectedUser && msg.receiver === currentUser))) {
                appendMessage(msg, false);
                if (msg.receiver === currentUser) {
                    markMessagesAsRead(msg.sender);
                }
            }
        })
        .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'private_messages' }, payload => {
            const el = document.getElementById(`msg-${payload.old.id}`);
            if (el) el.remove();
        })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'private_messages' }, () => {
            if (currentChatType === 'private') loadPrivateMessages();
        })
        .subscribe();
}

async function sendMessage(e) {
    e.preventDefault();
    const input = document.getElementById('message-input');
    const content = input.value.trim();
    if (!content && !selectedFile) return;

    let fileUrl = null;
    let fileType = null;

    if (selectedFile) {
        const fileName = `${Date.now()}_${selectedFile.name}`;
        const { error } = await client.storage.from('chat-files').upload(fileName, selectedFile);
        if (error) {
            alert('Fayl yuklashda xatolik: ' + error.message);
            return;
        }
        const { data: publicURL } = client.storage.from('chat-files').getPublicUrl(fileName);
        fileUrl = publicURL.publicUrl;
        fileType = selectedFile.type;
    }

    if (currentChatType === 'group') {
        await client.from('group_messages').insert([{
            sender: currentUser,
            content: content || (selectedFile && selectedFile.type.startsWith('audio/') ? '🎙️ Ovozli xabar' : selectedFile.name),
            file_url: fileUrl,
            file_type: fileType
        }]);
    } else if (currentChatType === 'private') {
        await client.from('private_messages').insert([{
            sender: currentUser,
            receiver: selectedUser,
            content: content || (selectedFile && selectedFile.type.startsWith('audio/') ? '🎙️ Ovozli xabar' : selectedFile.name),
            file_url: fileUrl,
            file_type: fileType,
            read: false
        }]);
    }

    input.value = '';
    selectedFile = null;
    document.getElementById('file-input').value = '';
    document.getElementById('file-preview').style.display = 'none';
}

function escapeHtml(text) {
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
    return text.replace(/[&<>"']/g, function(m) { return map[m]; });
}
