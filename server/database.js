const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

let votes = {};
let votesCast = [];
let comments = [];
let dataPath = null;

function loadData() {
  if (!dataPath) return;
  
  try {
    if (fs.existsSync(dataPath)) {
      const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
      votes = data.votes || {};
      votesCast = data.votesCast || [];
      comments = data.comments || [];
      console.log('数据已从文件加载');
    }
  } catch (e) {
    console.error('加载数据失败:', e.message);
    votes = {};
    votesCast = [];
    comments = [];
  }
}

function saveData() {
  if (!dataPath) return;
  
  try {
    const data = { votes, votesCast, comments };
    fs.writeFileSync(dataPath, JSON.stringify(data, null, 2));
  } catch (e) {
    console.error('保存数据失败:', e.message);
  }
}

function initDb() {
  const dataDir = path.join(__dirname, '../data');
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  dataPath = path.join(dataDir, 'votes.json');
  loadData();
}

function createVote({ title, description, options, endTime }, callback) {
  const id = uuidv4();
  const createdAt = Date.now();
  const endTimestamp = endTime ? new Date(endTime).getTime() : (Date.now() + 24 * 60 * 60 * 1000);
  
  votes[id] = {
    id,
    title,
    description: description || '',
    options: options.map((opt, idx) => ({
      id: `opt_${idx}`,
      text: opt.text || opt,
      votes: 0
    })),
    endTime: endTimestamp,
    status: 'active',
    createdAt
  };
  
  saveData();
  callback(id);
}

function getVoteById(voteId, callback) {
  const vote = votes[voteId];
  if (!vote) {
    return callback(null);
  }
  
  const result = {
    id: vote.id,
    title: vote.title,
    description: vote.description,
    options: vote.options.map(opt => ({ ...opt, votes: 0 })),
    endTime: vote.endTime,
    status: vote.status,
    createdAt: vote.createdAt,
    totalVotes: 0
  };
  
  let totalVotes = 0;
  votesCast.forEach((vc) => {
    if (vc.voteId === voteId) {
      const opt = result.options.find((o) => o.id === vc.optionId);
      if (opt) {
        opt.votes++;
        totalVotes++;
      }
    }
  });
  result.totalVotes = totalVotes;
  
  const now = Date.now();
  if (result.status === 'active' && now >= result.endTime) {
    result.status = 'closed';
  }
  
  callback(result);
}

function castVote(voteId, optionId, voterId, callback) {
  const votedAt = Date.now();
  
  const vote = votes[voteId];
  if (!vote) {
    return callback({ success: false, message: '投票不存在' });
  }
  
  const now = Date.now();
  if (vote.status === 'closed' || now >= vote.endTime) {
    return callback({ success: false, message: '投票已结束' });
  }
  
  const validOption = vote.options.find((o) => o.id === optionId);
  if (!validOption) {
    return callback({ success: false, message: '无效的选项' });
  }
  
  if (!voterId || typeof voterId !== 'string' || voterId.length < 5) {
    return callback({ success: false, message: '无效的投票者ID' });
  }
  
  const existingVoteIndex = votesCast.findIndex(
    (vc) => vc.voteId === voteId && vc.voterId === voterId
  );
  
  let isUpdate = false;
  let previousOption = null;
  
  if (existingVoteIndex !== -1) {
    if (votesCast[existingVoteIndex].optionId === optionId) {
      return callback({ success: false, message: '您已经投过这个选项了' });
    }
    previousOption = votesCast[existingVoteIndex].optionId;
    votesCast[existingVoteIndex] = { 
      voteId, 
      optionId, 
      voterId, 
      votedAt,
      previousOption,
      updatedAt: votedAt
    };
    isUpdate = true;
  } else {
    votesCast.push({ voteId, optionId, voterId, votedAt });
  }
  
  saveData();
  
  callback({ 
    success: true, 
    message: isUpdate ? '投票已更新' : '投票成功',
    isUpdate,
    previousOption
  });
}

function getVoterVote(voteId, voterId) {
  return votesCast.find((vc) => vc.voteId === voteId && vc.voterId === voterId) || null;
}

function getVoterVoteAsync(voteId, voterId, callback) {
  const voteRecord = getVoterVote(voteId, voterId);
  callback(voteRecord);
}

function getAllActiveVotes(callback) {
  const now = Date.now();
  
  const activeVotes = Object.values(votes)
    .filter((v) => v.status === 'active' && v.endTime > now)
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((v) => ({
      id: v.id,
      title: v.title,
      description: v.description,
      endTime: v.endTime,
      status: v.status,
      createdAt: v.createdAt
    }));
  
  callback(activeVotes);
}

function checkAndUpdateVoteStatus(callback) {
  const now = Date.now();
  const closedVoteIds = [];
  
  Object.keys(votes).forEach((voteId) => {
    const vote = votes[voteId];
    if (vote.status === 'active' && vote.endTime <= now) {
      vote.status = 'closed';
      closedVoteIds.push(voteId);
    }
  });
  
  if (closedVoteIds.length > 0) {
    saveData();
  }
  
  const updatedVotes = [];
  let processed = 0;
  
  if (closedVoteIds.length === 0) {
    return callback([]);
  }
  
  closedVoteIds.forEach((voteId) => {
    getVoteById(voteId, (updatedVote) => {
      processed++;
      if (updatedVote) {
        updatedVotes.push(updatedVote);
      }
      if (processed === closedVoteIds.length) {
        callback(updatedVotes);
      }
    });
  });
}

function addComment(voteId, text, voterId, callback) {
  if (!text || !text.trim()) {
    return callback({ success: false, message: '评论内容不能为空' });
  }
  
  if (!voterId || typeof voterId !== 'string' || voterId.length < 5) {
    return callback({ success: false, message: '无效的投票者ID' });
  }
  
  const vote = votes[voteId];
  if (!vote) {
    return callback({ success: false, message: '投票不存在' });
  }
  
  const comment = {
    id: uuidv4(),
    voteId,
    text: text.trim(),
    voterId,
    createdAt: Date.now()
  };
  
  comments.push(comment);
  saveData();
  
  callback({ success: true, comment });
}

function getCommentsByVoteId(voteId, callback) {
  const voteComments = comments
    .filter((c) => c.voteId === voteId)
    .sort((a, b) => b.createdAt - a.createdAt);
  
  callback(voteComments);
}

function deleteComment(commentId, voterId, callback) {
  const index = comments.findIndex((c) => c.id === commentId);
  if (index === -1) {
    return callback({ success: false, message: '评论不存在' });
  }
  
  const comment = comments[index];
  if (comment.voterId !== voterId) {
    return callback({ success: false, message: '无权删除此评论' });
  }
  
  comments.splice(index, 1);
  saveData();
  
  callback({ success: true });
}

function setVoteStatusForTest(voteId, status) {
  if (votes[voteId]) {
    votes[voteId].status = status;
    saveData();
  }
}

function resetDbForTest() {
  votes = {};
  votesCast = [];
  comments = [];
  dataPath = null;
}

module.exports = {
  initDb,
  createVote,
  getVoteById,
  castVote,
  getVoterVote,
  getVoterVoteAsync,
  getAllActiveVotes,
  checkAndUpdateVoteStatus,
  addComment,
  getCommentsByVoteId,
  deleteComment,
  resetDbForTest,
  setVoteStatusForTest
};
