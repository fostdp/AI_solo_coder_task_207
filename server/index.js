const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const cors = require('cors');
const path = require('path');
const QRCode = require('qrcode');
const { 
  initDb, 
  createVote, 
  getVoteById, 
  castVote, 
  getVoterVoteAsync,
  getAllActiveVotes, 
  checkAndUpdateVoteStatus,
  addComment,
  getCommentsByVoteId,
  deleteComment
} = require('./database');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../client/dist')));

initDb();

const statusCheckInterval = setInterval(() => {
  checkAndUpdateVoteStatus((updatedVotes) => {
    if (updatedVotes.length > 0) {
      wss.clients.forEach((client) => {
        if (client.readyState === WebSocket.OPEN) {
          client.send(JSON.stringify({
            type: 'vote_status_changed',
            votes: updatedVotes
          }));
        }
      });
    }
  });
}, 1000);

wss.on('connection', (ws) => {
  console.log('新的WebSocket连接');
  ws.on('message', (message) => {
    try {
      const data = JSON.parse(message);
      if (data.type === 'subscribe_vote' && data.voteId) {
        ws.voteId = data.voteId;
      }
    } catch (e) {
      console.error('消息解析错误:', e);
    }
  });
});

app.get('/api/qrcode', (req, res) => {
  const url = req.query.url;
  if (!url) {
    return res.status(400).json({ success: false, message: '缺少url参数' });
  }
  
  QRCode.toDataURL(url, { width: 256, margin: 2 }, (err, dataUrl) => {
    if (err) {
      return res.status(500).json({ success: false, message: '生成二维码失败' });
    }
    res.json({ success: true, dataUrl });
  });
});

app.get('/api/votes/active', (req, res) => {
  getAllActiveVotes((votes) => {
    res.json({ success: true, votes });
  });
});

app.get('/api/votes/:id', (req, res) => {
  const voteId = req.params.id;
  const voterId = req.headers['x-voter-id'];
  
  getVoteById(voteId, (vote) => {
    if (!vote) {
      return res.status(404).json({ success: false, message: '投票不存在' });
    }
    
    if (voterId) {
      getVoterVoteAsync(voteId, voterId, (voterVote) => {
        res.json({ 
          success: true, 
          vote,
          myVote: voterVote ? {
            optionId: voterVote.optionId,
            votedAt: voterVote.votedAt,
            updatedAt: voterVote.updatedAt,
            previousOption: voterVote.previousOption
          } : null
        });
      });
    } else {
      res.json({ success: true, vote, myVote: null });
    }
  });
});

app.post('/api/votes', (req, res) => {
  const { title, description, options, endTime } = req.body;
  
  if (!title || !options || options.length < 2) {
    return res.status(400).json({ 
      success: false, 
      message: '请提供投票标题和至少2个选项' 
    });
  }
  
  createVote({ title, description, options, endTime }, (voteId) => {
    getVoteById(voteId, (vote) => {
      res.json({ success: true, vote });
    });
  });
});

app.post('/api/votes/:id/vote', (req, res) => {
  const voteId = req.params.id;
  const { optionId } = req.body;
  const voterId = req.headers['x-voter-id'] || req.ip;
  
  if (!optionId) {
    return res.status(400).json({ success: false, message: '请选择选项' });
  }
  
  castVote(voteId, optionId, voterId, (result) => {
    if (!result.success) {
      return res.status(400).json(result);
    }
    
    getVoteById(voteId, (vote) => {
      wss.clients.forEach((client) => {
        if (client.readyState === WebSocket.OPEN && 
            (client.voteId === voteId || !client.voteId)) {
          client.send(JSON.stringify({
            type: 'vote_update',
            vote
          }));
        }
      });
      
      res.json(result);
    });
  });
});

app.get('/api/votes/:id/comments', (req, res) => {
  const voteId = req.params.id;
  getCommentsByVoteId(voteId, (comments) => {
    res.json({ success: true, comments });
  });
});

app.post('/api/votes/:id/comments', (req, res) => {
  const voteId = req.params.id;
  const { text } = req.body;
  const voterId = req.headers['x-voter-id'];
  
  addComment(voteId, text, voterId, (result) => {
    if (!result.success) {
      return res.status(400).json(result);
    }
    
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN && 
          (client.voteId === voteId || !client.voteId)) {
        client.send(JSON.stringify({
          type: 'comment_added',
          comment: result.comment,
          voteId
        }));
      }
    });
    
    res.json(result);
  });
});

app.delete('/api/votes/:id/comments/:commentId', (req, res) => {
  const { commentId } = req.params;
  const voterId = req.headers['x-voter-id'];
  
  deleteComment(commentId, voterId, (result) => {
    if (!result.success) {
      return res.status(400).json(result);
    }
    
    res.json(result);
  });
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../client/dist/index.html'));
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`服务器运行在 http://localhost:${PORT}`);
});

module.exports = { wss };
