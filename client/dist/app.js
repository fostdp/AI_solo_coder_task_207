const API_BASE = '/api';
let ws = null;
let currentVoteId = null;
let voterId = localStorage.getItem('voterId') || generateVoterId();
let refreshInterval = null;
let currentComments = [];
let myVoteInfo = null;
let isChangingVote = false;

localStorage.setItem('voterId', voterId);

function generateVoterId() {
    return 'voter_' + Math.random().toString(36).substr(2, 9) + '_' + Date.now();
}

function connectWebSocket() {
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${protocol}//${location.host}`);
    
    ws.onopen = () => {
        console.log('WebSocket连接成功');
        if (currentVoteId) {
            ws.send(JSON.stringify({ type: 'subscribe_vote', voteId: currentVoteId }));
            refreshVoteDetail();
        }
    };
    
    ws.onmessage = (event) => {
        const data = JSON.parse(event.data);
        if (data.type === 'vote_update' && currentVoteId === data.vote.id) {
            updateVoteDisplay(data.vote);
        }
        if (data.type === 'vote_status_changed') {
            const vote = data.votes.find(v => v.id === currentVoteId);
            if (vote) {
                updateVoteDisplay(vote);
            }
        }
        if (data.type === 'comment_added' && data.voteId === currentVoteId) {
            addCommentToList(data.comment);
        }
    };
    
    ws.onclose = () => {
        console.log('WebSocket连接关闭，3秒后重连...');
        setTimeout(connectWebSocket, 3000);
    };
}

async function apiRequest(url, options = {}) {
    const defaultHeaders = {
        'Content-Type': 'application/json',
        'x-voter-id': voterId
    };
    
    const response = await fetch(API_BASE + url, {
        ...options,
        headers: { ...defaultHeaders, ...options.headers }
    });
    
    return response.json();
}

function showToast(message) {
    const existing = document.querySelector('.toast');
    if (existing) existing.remove();
    
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    document.body.appendChild(toast);
    
    setTimeout(() => toast.remove(), 3000);
}

function formatTime(timestamp) {
    const date = new Date(timestamp);
    return date.toLocaleString('zh-CN');
}

function formatCountdown(endTime) {
    const now = Date.now();
    const diff = endTime - now;
    
    if (diff <= 0) return '已结束';
    
    const hours = Math.floor(diff / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((diff % (1000 * 60)) / 1000);
    
    if (hours > 0) {
        return `${hours}小时 ${minutes}分钟 ${seconds}秒`;
    }
    return `${minutes}分钟 ${seconds}秒`;
}

function clearRefreshInterval() {
    if (refreshInterval) {
        clearInterval(refreshInterval);
        refreshInterval = null;
    }
}

function startRefreshTimer(voteId) {
    clearRefreshInterval();
    refreshInterval = setInterval(() => {
        if (currentVoteId === voteId) {
            refreshVoteDetail();
        } else {
            clearRefreshInterval();
        }
    }, 3000);
}

async function refreshVoteDetail() {
    if (!currentVoteId) return;
    const result = await apiRequest(`/votes/${currentVoteId}`);
    if (result.success) {
        myVoteInfo = result.myVote;
        updateVoteDisplay(result.vote);
    }
}

function renderHomePage() {
    currentVoteId = null;
    myVoteInfo = null;
    currentComments = [];
    clearRefreshInterval();
    const app = document.getElementById('app');
    
    app.innerHTML = `
        <div class="container">
            <div class="header">
                <h1>🎯 社团投票箱</h1>
                <p>匿名投票，公平公正</p>
            </div>
            <div class="content">
                <button class="btn btn-primary" onclick="renderCreateVotePage()">
                    🔐 社长发起投票
                </button>
                <button class="btn btn-secondary" onclick="renderVotesListPage()">
                    📋 查看投票列表
                </button>
            </div>
        </div>
    `;
}

function renderVotesListPage() {
    currentVoteId = null;
    myVoteInfo = null;
    currentComments = [];
    clearRefreshInterval();
    const app = document.getElementById('app');
    app.innerHTML = `
        <div class="container">
            <div class="header">
                <h1>📋 投票列表</h1>
                <p>选择一个投票查看详情</p>
            </div>
            <div class="content">
                <div class="back-link" onclick="renderHomePage()">← 返回首页</div>
                <div id="votes-list">
                    <div style="text-align: center; color: #888; padding: 40px;">加载中...</div>
                </div>
            </div>
        </div>
    `;
    
    loadVotesList();
}

async function loadVotesList() {
    const result = await apiRequest('/votes/active');
    const listEl = document.getElementById('votes-list');
    
    if (!result.votes || result.votes.length === 0) {
        listEl.innerHTML = `
            <div style="text-align: center; color: #888; padding: 40px;">
                暂无进行中的投票
            </div>
        `;
        return;
    }
    
    listEl.innerHTML = result.votes.map(vote => `
        <div class="vote-card ${vote.status}" onclick="renderVoteDetailPage('${vote.id}')">
            <div class="vote-title">${escapeHtml(vote.title)}</div>
            ${vote.description ? `<div class="vote-desc">${escapeHtml(vote.description)}</div>` : ''}
            <div class="vote-meta">
                <span class="status status-${vote.status}">${vote.status === 'active' ? '进行中' : '已结束'}</span>
                <span>截止: ${formatTime(vote.endTime)}</span>
            </div>
        </div>
    `).join('');
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function renderCreateVotePage() {
    clearRefreshInterval();
    const app = document.getElementById('app');
    
    const defaultEndTime = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const formattedEndTime = defaultEndTime.toISOString().slice(0, 16);
    
    app.innerHTML = `
        <div class="container">
            <div class="header">
                <h1>🔐 发起投票</h1>
                <p>创建新的匿名投票</p>
            </div>
            <div class="content">
                <div class="back-link" onclick="renderHomePage()">← 返回首页</div>
                
                <div class="form-group">
                    <label>投票标题 *</label>
                    <input type="text" id="vote-title" placeholder="例如：下周活动去哪里？">
                </div>
                
                <div class="form-group">
                    <label>投票描述（可选）</label>
                    <textarea id="vote-desc" rows="3" placeholder="补充说明..."></textarea>
                </div>
                
                <div class="form-group">
                    <label>截止时间</label>
                    <input type="datetime-local" id="vote-endtime" value="${formattedEndTime}">
                </div>
                
                <div class="form-group">
                    <label>投票选项 *</label>
                    <div id="options-container">
                        <div class="option-item">
                            <input type="text" class="option-input" placeholder="选项 1">
                            <button class="btn btn-remove" onclick="removeOption(this)">✕</button>
                        </div>
                        <div class="option-item">
                            <input type="text" class="option-input" placeholder="选项 2">
                            <button class="btn btn-remove" onclick="removeOption(this)">✕</button>
                        </div>
                    </div>
                    <button class="btn btn-secondary" onclick="addOption()" style="margin-top: 10px;">
                        + 添加选项
                    </button>
                </div>
                
                <button class="btn btn-primary" onclick="createVote()">
                    🚀 创建投票
                </button>
            </div>
        </div>
    `;
}

function addOption() {
    const container = document.getElementById('options-container');
    const count = container.querySelectorAll('.option-item').length + 1;
    const div = document.createElement('div');
    div.className = 'option-item';
    div.innerHTML = `
        <input type="text" class="option-input" placeholder="选项 ${count}">
        <button class="btn btn-remove" onclick="removeOption(this)">✕</button>
    `;
    container.appendChild(div);
}

function removeOption(btn) {
    const container = document.getElementById('options-container');
    if (container.querySelectorAll('.option-item').length > 2) {
        btn.parentElement.remove();
    } else {
        showToast('至少需要2个选项');
    }
}

async function createVote() {
    const title = document.getElementById('vote-title').value.trim();
    const description = document.getElementById('vote-desc').value.trim();
    const endTime = document.getElementById('vote-endtime').value;
    const optionInputs = document.querySelectorAll('.option-input');
    
    const options = [];
    optionInputs.forEach(input => {
        const val = input.value.trim();
        if (val) options.push({ text: val });
    });
    
    if (!title) {
        showToast('请输入投票标题');
        return;
    }
    
    if (options.length < 2) {
        showToast('请至少填写2个有效选项');
        return;
    }
    
    const result = await apiRequest('/votes', {
        method: 'POST',
        body: JSON.stringify({ title, description, options, endTime })
    });
    
    if (result.success) {
        showToast('投票创建成功！');
        renderVoteCreatedPage(result.vote);
    } else {
        showToast(result.message || '创建失败');
    }
}

async function renderVoteCreatedPage(vote) {
    const voteUrl = `${location.origin}/#/vote/${vote.id}`;
    const app = document.getElementById('app');
    
    app.innerHTML = `
        <div class="container">
            <div class="header">
                <h1>✅ 投票已创建</h1>
                <p>分享二维码给成员投票</p>
            </div>
            <div class="content">
                <div class="back-link" onclick="renderHomePage()">← 返回首页</div>
                
                <div class="vote-card active" style="cursor: default;">
                    <div class="vote-title">${escapeHtml(vote.title)}</div>
                    ${vote.description ? `<div class="vote-desc">${escapeHtml(vote.description)}</div>` : ''}
                    <div class="vote-meta">
                        <span class="status status-active">进行中</span>
                        <span>截止: ${formatTime(vote.endTime)}</span>
                    </div>
                </div>
                
                <div class="qr-container">
                    <p style="margin-bottom: 15px; font-weight: 600;">扫码投票</p>
                    <img id="qrcode-img" style="width: 256px; height: 256px;" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" />
                    <div class="vote-url">${voteUrl}</div>
                </div>
                
                <button class="btn btn-primary" onclick="renderVoteDetailPage('${vote.id}')">
                    📊 查看实时结果
                </button>
                <button class="btn btn-secondary" onclick="navigator.clipboard.writeText('${voteUrl}').then(() => showToast('链接已复制'))">
                    📋 复制投票链接
                </button>
            </div>
        </div>
    `;
    
    const qrResult = await apiRequest(`/qrcode?url=${encodeURIComponent(voteUrl)}`);
    if (qrResult.success) {
        const img = document.getElementById('qrcode-img');
        if (img) img.src = qrResult.dataUrl;
    }
}

async function renderVoteDetailPage(voteId) {
    currentVoteId = voteId;
    myVoteInfo = null;
    isChangingVote = false;
    if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'subscribe_vote', voteId }));
    }
    
    const app = document.getElementById('app');
    app.innerHTML = `
        <div class="container">
            <div class="header">
                <h1>📊 投票详情</h1>
                <p>实时计票</p>
            </div>
            <div class="content">
                <div class="back-link" onclick="renderVotesListPage()">← 返回列表</div>
                <div id="vote-content">
                    <div style="text-align: center; color: #888; padding: 40px;">加载中...</div>
                </div>
            </div>
        </div>
    `;
    
    await loadVoteDetail(voteId);
    await loadComments(voteId);
    startCountdownTimer(voteId);
    startRefreshTimer(voteId);
}

let countdownInterval = null;

function startCountdownTimer(voteId) {
    if (countdownInterval) clearInterval(countdownInterval);
    countdownInterval = setInterval(() => {
        if (currentVoteId === voteId) {
            const countdownEl = document.getElementById('countdown-display');
            const endTimeEl = document.getElementById('vote-endtime-data');
            if (countdownEl && endTimeEl) {
                const endTime = parseInt(endTimeEl.textContent);
                countdownEl.textContent = formatCountdown(endTime);
            }
        } else {
            clearInterval(countdownInterval);
        }
    }, 1000);
}

async function loadVoteDetail(voteId) {
    const result = await apiRequest(`/votes/${voteId}`);
    if (result.success) {
        myVoteInfo = result.myVote;
        updateVoteDisplay(result.vote);
    } else {
        document.getElementById('vote-content').innerHTML = `
            <div style="text-align: center; color: #c62828; padding: 40px;">
                ${result.message || '加载失败'}
            </div>
        `;
    }
}

async function loadComments(voteId) {
    const result = await apiRequest(`/votes/${voteId}/comments`);
    if (result.success) {
        currentComments = result.comments;
        renderCommentsList();
    }
}

function updateVoteDisplay(vote) {
    const container = document.getElementById('vote-content');
    if (!container) return;
    
    const serverIsClosed = vote.status === 'closed';
    const localTimeIsUp = Date.now() >= vote.endTime;
    const isClosed = serverIsClosed || localTimeIsUp;
    
    const hasVoted = !!myVoteInfo;
    
    let optionsHtml = '';
    vote.options.forEach((option, index) => {
        const percentage = vote.totalVotes > 0 
            ? ((option.votes / vote.totalVotes) * 100).toFixed(1) 
            : 0;
        
        const isMyVote = myVoteInfo && myVoteInfo.optionId === option.id;
        const currentVoteClass = isMyVote ? 'current-vote' : '';
        
        optionsHtml += `
            <div class="option-card ${isClosed ? '' : 'selectable'} ${currentVoteClass}" 
                 data-option-id="${option.id}"
                 ${!isClosed ? `onclick="selectOption('${option.id}', this)"` : ''}>
                <div class="option-text">
                    ${String.fromCharCode(65 + index)}. ${escapeHtml(option.text)}
                </div>
                ${isClosed || hasVoted ? `
                    <div class="progress-bar">
                        <div class="progress-fill" style="width: ${percentage}%"></div>
                    </div>
                    <div class="option-stats">
                        <span>${option.votes} 票</span>
                        <span>${percentage}%</span>
                    </div>
                ` : ''}
            </div>
        `;
    });
    
    let myVoteInfoHtml = '';
    if (hasVoted && !isClosed) {
        const myOption = vote.options.find(o => o.id === myVoteInfo.optionId);
        const updatedText = myVoteInfo.updatedAt ? ` (已修改)` : '';
        myVoteInfoHtml = `
            <div style="text-align: center; color: #2e7d32; padding: 15px;">
                ✅ 您已投票：<strong>${myOption ? escapeHtml(myOption.text) : ''}</strong>${updatedText}
            </div>
            <button class="btn btn-warning" onclick="startChangeVote()">
                🔄 修改我的投票
            </button>
        `;
    }
    
    container.innerHTML = `
        <div id="vote-endtime-data" style="display: none;">${vote.endTime}</div>
        
        <div class="vote-card ${isClosed ? 'closed' : 'active'}" style="cursor: default;">
            <div class="vote-title">${escapeHtml(vote.title)}</div>
            ${vote.description ? `<div class="vote-desc">${escapeHtml(vote.description)}</div>` : ''}
            <div class="vote-meta">
                <span class="status ${isClosed ? 'status-closed' : 'status-active'}">
                    ${isClosed ? '已结束' : '进行中'}
                </span>
                <span>截止: ${formatTime(vote.endTime)}</span>
            </div>
        </div>
        
        <div class="countdown" id="countdown-display">
            ${formatCountdown(vote.endTime)}
        </div>
        
        <div class="total-votes">
            总票数: <strong>${vote.totalVotes}</strong> 票
        </div>
        
        <div id="options-container">
            ${optionsHtml}
        </div>
        
        ${!isClosed && !hasVoted ? `
            <button class="btn btn-primary" id="submit-btn" disabled onclick="submitVote('${vote.id}')">
                确认投票
            </button>
        ` : ''}
        
        ${myVoteInfoHtml}
        
        ${isClosed ? `
            <div style="text-align: center; color: #c62828; padding: 15px; font-weight: 600;">
                🔒 投票已截止，最终结果已公示
            </div>
        ` : ''}
        
        <div class="comments-section">
            <h3>💬 评论区</h3>
            
            <div class="comment-input-container">
                <textarea id="comment-input" placeholder="发表评论（匿名）..."></textarea>
                <button class="btn btn-primary" onclick="submitComment('${vote.id}')">
                    发送
                </button>
            </div>
            
            <div id="comments-list">
                <div class="no-comments">暂无评论，快来抢沙发！</div>
            </div>
        </div>
    `;
    
    if (currentComments && currentComments.length > 0) {
        renderCommentsList();
    }
}

function startChangeVote() {
    isChangingVote = true;
    const submitBtn = document.getElementById('submit-btn');
    if (submitBtn) {
        submitBtn.style.display = 'block';
        submitBtn.disabled = true;
        submitBtn.textContent = '修改投票';
    }
    
    const options = document.querySelectorAll('.option-card.selectable');
    options.forEach(opt => {
        opt.classList.remove('current-vote');
        opt.style.pointerEvents = 'auto';
    });
    
    showToast('请选择新的选项');
}

function selectOption(optionId, element) {
    if (!isChangingVote && myVoteInfo) {
        return;
    }
    
    document.querySelectorAll('.option-card.selectable').forEach(el => {
        el.classList.remove('selected');
    });
    element.classList.add('selected');
    
    const submitBtn = document.getElementById('submit-btn');
    if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.dataset.selectedOption = optionId;
    }
}

async function submitVote(voteId) {
    const submitBtn = document.getElementById('submit-btn');
    const optionId = submitBtn.dataset.selectedOption;
    
    if (!optionId) {
        showToast('请先选择一个选项');
        return;
    }
    
    submitBtn.disabled = true;
    submitBtn.textContent = isChangingVote ? '修改中...' : '提交中...';
    
    const result = await apiRequest(`/votes/${voteId}/vote`, {
        method: 'POST',
        body: JSON.stringify({ optionId })
    });
    
    if (result.success) {
        myVoteInfo = { optionId };
        isChangingVote = false;
        showToast(result.message);
        await refreshVoteDetail();
    } else {
        showToast(result.message || '投票失败');
        submitBtn.disabled = false;
        submitBtn.textContent = isChangingVote ? '修改投票' : '确认投票';
    }
}

async function submitComment(voteId) {
    const input = document.getElementById('comment-input');
    const text = input.value.trim();
    
    if (!text) {
        showToast('请输入评论内容');
        return;
    }
    
    input.value = '';
    
    const result = await apiRequest(`/votes/${voteId}/comments`, {
        method: 'POST',
        body: JSON.stringify({ text })
    });
    
    if (result.success) {
        showToast('评论成功！');
    } else {
        showToast(result.message || '评论失败');
    }
}

function addCommentToList(comment) {
    const exists = currentComments.some(c => c.id === comment.id);
    if (!exists) {
        currentComments.unshift(comment);
        renderCommentsList();
    }
}

function renderCommentsList() {
    const listEl = document.getElementById('comments-list');
    if (!listEl) return;
    
    if (!currentComments || currentComments.length === 0) {
        listEl.innerHTML = `<div class="no-comments">暂无评论，快来抢沙发！</div>`;
        return;
    }
    
    listEl.innerHTML = currentComments.map(comment => {
        const isMine = comment.voterId === voterId;
        return `
            <div class="comment-item ${isMine ? 'mine' : ''}">
                <div class="comment-header">
                    <span class="comment-author">${isMine ? '我' : '匿名用户'}</span>
                    <div style="display: flex; align-items: center; gap: 10px;">
                        <span class="comment-time">${formatTime(comment.createdAt)}</span>
                        ${isMine ? `
                            <button class="comment-delete" onclick="deleteComment('${comment.id}')">
                                删除
                            </button>
                        ` : ''}
                    </div>
                </div>
                <div class="comment-text">${escapeHtml(comment.text)}</div>
            </div>
        `;
    }).join('');
}

async function deleteComment(commentId) {
    if (!confirm('确定要删除这条评论吗？')) return;
    
    const result = await apiRequest(`/votes/${currentVoteId}/comments/${commentId}`, {
        method: 'DELETE'
    });
    
    if (result.success) {
        currentComments = currentComments.filter(c => c.id !== commentId);
        renderCommentsList();
        showToast('评论已删除');
    } else {
        showToast(result.message || '删除失败');
    }
}

function handleHashRoute() {
    const hash = window.location.hash || '#/';
    
    if (hash.startsWith('#/vote/')) {
        const voteId = hash.replace('#/vote/', '');
        if (voteId) {
            if (!ws) connectWebSocket();
            renderVoteDetailPage(voteId);
            return;
        }
    }
    
    renderHomePage();
}

window.addEventListener('hashchange', handleHashRoute);

document.addEventListener('DOMContentLoaded', () => {
    connectWebSocket();
    handleHashRoute();
});
