const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('http');
const WebSocket = require('ws');
const db = require('../server/database');

const TEST_PORT = 3001;

let server;

function makeRequest(options, body = null) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: 'localhost',
      port: TEST_PORT,
      ...options,
      headers: {
        'Content-Type': 'application/json',
        'x-voter-id': 'test_voter',
        ...options.headers
      }
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => data += chunk);
      res.on('end', () => {
        try {
          resolve({
            statusCode: res.statusCode,
            body: data ? JSON.parse(data) : null
          });
        } catch (e) {
          resolve({ statusCode: res.statusCode, body: data });
        }
      });
    });
    
    req.on('error', reject);
    
    if (body) {
      req.write(JSON.stringify(body));
    }
    req.end();
  });
}

function createTestServer() {
  const express = require('express');
  const http = require('http');
  const WebSocket = require('ws');
  const cors = require('cors');
  
  const app = express();
  const server = http.createServer(app);
  const wss = new WebSocket.Server({ server });
  
  app.use(cors());
  app.use(express.json());
  
  db.resetDbForTest();
  
  app.get('/api/qrcode', (req, res) => {
    res.json({ success: true, dataUrl: 'data:image/png;base64,test' });
  });
  
  app.get('/api/votes/active', (req, res) => {
    db.getAllActiveVotes((votes) => {
      res.json({ success: true, votes });
    });
  });
  
  app.get('/api/votes/:id', (req, res) => {
    db.getVoteById(req.params.id, (vote) => {
      if (!vote) {
        return res.status(404).json({ success: false, message: '投票不存在' });
      }
      res.json({ success: true, vote });
    });
  });
  
  app.post('/api/votes', (req, res) => {
    const { title, description, options, endTime } = req.body;
    
    if (!title || !options || options.length < 2) {
      return res.status(400).json({ success: false, message: '请提供投票标题和至少2个选项' });
    }
    
    db.createVote({ title, description, options, endTime }, (voteId) => {
      db.getVoteById(voteId, (vote) => {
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
    
    db.castVote(voteId, optionId, voterId, (result) => {
      if (!result.success) {
        return res.status(400).json(result);
      }
      
      db.getVoteById(voteId, (vote) => {
        wss.clients.forEach((client) => {
          if (client.readyState === WebSocket.OPEN) {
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
    db.getCommentsByVoteId(req.params.id, (comments) => {
      res.json({ success: true, comments });
    });
  });
  
  app.post('/api/votes/:id/comments', (req, res) => {
    const voteId = req.params.id;
    const { text } = req.body;
    const voterId = req.headers['x-voter-id'] || req.ip;
    
    db.addComment(voteId, voterId, text, (result) => {
      if (!result.success) {
        return res.status(400).json(result);
      }
      
      wss.clients.forEach((client) => {
        if (client.readyState === WebSocket.OPEN) {
          client.send(JSON.stringify({
            type: 'comment_added',
            voteId,
            comment: result.comment
          }));
        }
      });
      
      res.json(result);
    });
  });
  
  app.delete('/api/votes/:id/comments/:commentId', (req, res) => {
    const { id: voteId, commentId } = req.params;
    const voterId = req.headers['x-voter-id'] || req.ip;
    
    db.deleteComment(voteId, commentId, voterId, (result) => {
      if (!result.success) {
        return res.status(400).json(result);
      }
      res.json(result);
    });
  });
  
  return { server, app };
}

describe('API集成测试', () => {
  before(() => {
    return new Promise((resolve) => {
      const testServer = createTestServer();
      server = testServer.server;
      server.listen(TEST_PORT, resolve);
    });
  });
  
  after(() => {
    return new Promise((resolve) => {
      if (server) {
        server.close(resolve);
      } else {
        resolve();
      }
    });
  });
  
  describe('创建投票 API', () => {
    it('POST /api/votes 应该成功创建投票', async () => {
      const res = await makeRequest(
        { method: 'POST', path: '/api/votes' },
        {
          title: 'API测试投票',
          description: '测试描述',
          options: [{ text: '选项1' }, { text: '选项2' }]
        }
      );
      
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.body.success, true);
      assert.ok(res.body.vote.id);
      assert.strictEqual(res.body.vote.title, 'API测试投票');
      assert.strictEqual(res.body.vote.options.length, 2);
    });
    
    it('POST /api/votes 没有标题应该返回400', async () => {
      const res = await makeRequest(
        { method: 'POST', path: '/api/votes' },
        {
          options: [{ text: '选项1' }, { text: '选项2' }]
        }
      );
      
      assert.strictEqual(res.statusCode, 400);
      assert.strictEqual(res.body.success, false);
    });
    
    it('POST /api/votes 少于2个选项应该返回400', async () => {
      const res = await makeRequest(
        { method: 'POST', path: '/api/votes' },
        {
          title: '测试',
          options: [{ text: '选项1' }]
        }
      );
      
      assert.strictEqual(res.statusCode, 400);
      assert.strictEqual(res.body.success, false);
    });
  });
  
  describe('获取投票 API', () => {
    it('GET /api/votes/:id 应该获取投票详情', async () => {
      db.resetDbForTest();
      
      const createRes = await makeRequest(
        { method: 'POST', path: '/api/votes' },
        {
          title: '获取测试',
          options: [{ text: 'A' }, { text: 'B' }]
        }
      );
      
      const voteId = createRes.body.vote.id;
      const getRes = await makeRequest(
        { method: 'GET', path: `/api/votes/${voteId}` }
      );
      
      assert.strictEqual(getRes.statusCode, 200);
      assert.strictEqual(getRes.body.success, true);
      assert.strictEqual(getRes.body.vote.id, voteId);
    });
    
    it('GET /api/votes/:id 不存在的投票应该返回404', async () => {
      const res = await makeRequest(
        { method: 'GET', path: '/api/votes/nonexistent' }
      );
      
      assert.strictEqual(res.statusCode, 404);
    });
    
    it('GET /api/votes/active 应该获取活跃投票列表', async () => {
      db.resetDbForTest();
      
      await makeRequest(
        { method: 'POST', path: '/api/votes' },
        {
          title: '活跃投票',
          options: [{ text: 'A' }, { text: 'B' }]
        }
      );
      
      const res = await makeRequest(
        { method: 'GET', path: '/api/votes/active' }
      );
      
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.body.success, true);
      assert.ok(Array.isArray(res.body.votes));
    });
  });
  
  describe('投票 API', () => {
    it('POST /api/votes/:id/vote 应该成功投票', async () => {
      db.resetDbForTest();
      
      const createRes = await makeRequest(
        { method: 'POST', path: '/api/votes' },
        {
          title: '投票测试',
          options: [{ text: 'A' }, { text: 'B' }]
        }
      );
      
      const voteId = createRes.body.vote.id;
      const optionId = createRes.body.vote.options[0].id;
      
      const voteRes = await makeRequest(
        { 
          method: 'POST', 
          path: `/api/votes/${voteId}/vote`,
          headers: { 'x-voter-id': 'unique_voter_1' }
        },
        { optionId }
      );
      
      assert.strictEqual(voteRes.statusCode, 200);
      assert.strictEqual(voteRes.body.success, true);
    });
    
    it('POST /api/votes/:id/vote 二次投票应该更新投票', async () => {
      db.resetDbForTest();
      
      const createRes = await makeRequest(
        { method: 'POST', path: '/api/votes' },
        {
          title: '二次投票测试',
          options: [{ text: 'A' }, { text: 'B' }]
        }
      );
      
      const voteId = createRes.body.vote.id;
      const optionA = createRes.body.vote.options[0].id;
      const optionB = createRes.body.vote.options[1].id;
      
      const firstRes = await makeRequest(
        { 
          method: 'POST', 
          path: `/api/votes/${voteId}/vote`,
          headers: { 'x-voter-id': 'change_voter' }
        },
        { optionId: optionA }
      );
      
      assert.strictEqual(firstRes.statusCode, 200);
      assert.strictEqual(firstRes.body.success, true);
      assert.strictEqual(firstRes.body.message, '投票成功');
      
      const secondRes = await makeRequest(
        { 
          method: 'POST', 
          path: `/api/votes/${voteId}/vote`,
          headers: { 'x-voter-id': 'change_voter' }
        },
        { optionId: optionB }
      );
      
      assert.strictEqual(secondRes.statusCode, 200);
      assert.strictEqual(secondRes.body.success, true);
      assert.strictEqual(secondRes.body.message, '投票已更新');
    });
    
    it('POST /api/votes/:id/vote 已过期投票应该被拒绝', async () => {
      db.resetDbForTest();
      
      const pastTime = new Date(Date.now() - 60000);
      
      const createRes = await makeRequest(
        { method: 'POST', path: '/api/votes' },
        {
          title: '过期投票测试',
          options: [{ text: 'A' }, { text: 'B' }],
          endTime: pastTime.toISOString()
        }
      );
      
      const voteId = createRes.body.vote.id;
      const optionId = createRes.body.vote.options[0].id;
      
      const voteRes = await makeRequest(
        { 
          method: 'POST', 
          path: `/api/votes/${voteId}/vote`,
          headers: { 'x-voter-id': 'test_voter_expired' }
        },
        { optionId }
      );
      
      assert.strictEqual(voteRes.statusCode, 400);
      assert.strictEqual(voteRes.body.success, false);
      assert.strictEqual(voteRes.body.message, '投票已结束');
    });
    
    it('POST /api/votes/:id/vote 无效选项应该被拒绝', async () => {
      db.resetDbForTest();
      
      const createRes = await makeRequest(
        { method: 'POST', path: '/api/votes' },
        {
          title: '无效选项测试',
          options: [{ text: 'A' }, { text: 'B' }]
        }
      );
      
      const voteId = createRes.body.vote.id;
      
      const voteRes = await makeRequest(
        { 
          method: 'POST', 
          path: `/api/votes/${voteId}/vote`,
          headers: { 'x-voter-id': 'test_voter_invalid' }
        },
        { optionId: 'invalid_option' }
      );
      
      assert.strictEqual(voteRes.statusCode, 400);
      assert.strictEqual(voteRes.body.success, false);
      assert.strictEqual(voteRes.body.message, '无效的选项');
    });
  });
  
  describe('投票统计 API', () => {
    it('投票后应该正确更新统计', async () => {
      db.resetDbForTest();
      
      const createRes = await makeRequest(
        { method: 'POST', path: '/api/votes' },
        {
          title: '统计测试',
          options: [{ text: 'A' }, { text: 'B' }]
        }
      );
      
      const voteId = createRes.body.vote.id;
      const opt0 = createRes.body.vote.options[0].id;
      const opt1 = createRes.body.vote.options[1].id;
      
      await makeRequest(
        { method: 'POST', path: `/api/votes/${voteId}/vote`, headers: { 'x-voter-id': 'stat1' } },
        { optionId: opt0 }
      );
      await makeRequest(
        { method: 'POST', path: `/api/votes/${voteId}/vote`, headers: { 'x-voter-id': 'stat2' } },
        { optionId: opt0 }
      );
      await makeRequest(
        { method: 'POST', path: `/api/votes/${voteId}/vote`, headers: { 'x-voter-id': 'stat3' } },
        { optionId: opt1 }
      );
      
      const getRes = await makeRequest(
        { method: 'GET', path: `/api/votes/${voteId}` }
      );
      
      assert.strictEqual(getRes.body.vote.totalVotes, 3);
      assert.strictEqual(getRes.body.vote.options[0].votes, 2);
      assert.strictEqual(getRes.body.vote.options[1].votes, 1);
    });
  });
  
  describe('WebSocket实时推送测试', () => {
    it('投票后应该通过WebSocket推送更新', () => {
      return new Promise(async (resolve, reject) => {
        db.resetDbForTest();
        
        const createRes = await makeRequest(
          { method: 'POST', path: '/api/votes' },
          {
            title: 'WebSocket测试',
            options: [{ text: 'A' }, { text: 'B' }]
          }
        );
        
        const voteId = createRes.body.vote.id;
        const optionId = createRes.body.vote.options[0].id;
        
        const ws = new WebSocket(`ws://localhost:${TEST_PORT}`);
        let timeout;
        
        ws.on('open', () => {
          ws.send(JSON.stringify({ type: 'subscribe_vote', voteId }));
          
          makeRequest(
            { method: 'POST', path: `/api/votes/${voteId}/vote`, headers: { 'x-voter-id': 'ws_tester' } },
            { optionId }
          );
          
          timeout = setTimeout(() => {
            ws.close();
            reject(new Error('WebSocket消息超时'));
          }, 5000);
        });
        
        ws.on('message', (data) => {
          try {
            const msg = JSON.parse(data);
            if (msg.type === 'vote_update') {
              clearTimeout(timeout);
              assert.strictEqual(msg.vote.id, voteId);
              assert.strictEqual(msg.vote.totalVotes, 1);
              ws.close();
              resolve();
            }
          } catch (e) {
            clearTimeout(timeout);
            ws.close();
            reject(e);
          }
        });
        
        ws.on('error', (err) => {
          clearTimeout(timeout);
          reject(err);
        });
      });
    });
  });
  
  describe('状态校验测试', () => {
    it('getVoteById 应该返回过期投票的closed状态', async () => {
      db.resetDbForTest();
      
      const pastTime = new Date(Date.now() - 60000);
      
      const createRes = await makeRequest(
        { method: 'POST', path: '/api/votes' },
        {
          title: '状态测试',
          options: [{ text: 'A' }, { text: 'B' }],
          endTime: pastTime.toISOString()
        }
      );
      
      const voteId = createRes.body.vote.id;
      
      const getRes = await makeRequest(
        { method: 'GET', path: `/api/votes/${voteId}` }
      );
      
      assert.strictEqual(getRes.body.vote.status, 'closed');
    });
  });
  
  describe('评论 API 测试', () => {
    it('POST /api/votes/:id/comments 应该成功添加评论', async () => {
      db.resetDbForTest();
      
      const createRes = await makeRequest(
        { method: 'POST', path: '/api/votes' },
        {
          title: '评论API测试',
          options: [{ text: 'A' }, { text: 'B' }]
        }
      );
      
      const voteId = createRes.body.vote.id;
      
      const commentRes = await makeRequest(
        { 
          method: 'POST', 
          path: `/api/votes/${voteId}/comments`,
          headers: { 'x-voter-id': 'comment_tester' }
        },
        { text: '测试评论内容' }
      );
      
      assert.strictEqual(commentRes.statusCode, 200);
      assert.strictEqual(commentRes.body.success, true);
      assert.ok(commentRes.body.comment.id);
    });
    
    it('GET /api/votes/:id/comments 应该获取评论列表', async () => {
      db.resetDbForTest();
      
      const createRes = await makeRequest(
        { method: 'POST', path: '/api/votes' },
        {
          title: '评论列表测试',
          options: [{ text: 'A' }]
        }
      );
      
      const voteId = createRes.body.vote.id;
      
      await makeRequest(
        { method: 'POST', path: `/api/votes/${voteId}/comments`, headers: { 'x-voter-id': 'c1' } },
        { text: '第一条' }
      );
      await makeRequest(
        { method: 'POST', path: `/api/votes/${voteId}/comments`, headers: { 'x-voter-id': 'c2' } },
        { text: '第二条' }
      );
      
      const listRes = await makeRequest(
        { method: 'GET', path: `/api/votes/${voteId}/comments` }
      );
      
      assert.strictEqual(listRes.statusCode, 200);
      assert.strictEqual(listRes.body.comments.length, 2);
    });
    
    it('DELETE /api/votes/:id/comments/:commentId 应该可以删除自己的评论', async () => {
      db.resetDbForTest();
      
      const createRes = await makeRequest(
        { method: 'POST', path: '/api/votes' },
        {
          title: '删除评论测试',
          options: [{ text: 'A' }]
        }
      );
      
      const voteId = createRes.body.vote.id;
      
      const commentRes = await makeRequest(
        { method: 'POST', path: `/api/votes/${voteId}/comments`, headers: { 'x-voter-id': 'del_user' } },
        { text: '要删除的评论' }
      );
      
      const commentId = commentRes.body.comment.id;
      
      const deleteRes = await makeRequest(
        { 
          method: 'DELETE', 
          path: `/api/votes/${voteId}/comments/${commentId}`,
          headers: { 'x-voter-id': 'del_user' }
        }
      );
      
      assert.strictEqual(deleteRes.statusCode, 200);
      assert.strictEqual(deleteRes.body.success, true);
      
      const listRes = await makeRequest(
        { method: 'GET', path: `/api/votes/${voteId}/comments` }
      );
      assert.strictEqual(listRes.body.comments.length, 0);
    });
    
    it('DELETE 不能删除他人的评论', async () => {
      db.resetDbForTest();
      
      const createRes = await makeRequest(
        { method: 'POST', path: '/api/votes' },
        {
          title: '权限测试',
          options: [{ text: 'A' }]
        }
      );
      
      const voteId = createRes.body.vote.id;
      
      const commentRes = await makeRequest(
        { method: 'POST', path: `/api/votes/${voteId}/comments`, headers: { 'x-voter-id': 'owner' } },
        { text: '我的评论' }
      );
      
      const commentId = commentRes.body.comment.id;
      
      const deleteRes = await makeRequest(
        { 
          method: 'DELETE', 
          path: `/api/votes/${voteId}/comments/${commentId}`,
          headers: { 'x-voter-id': 'hacker' }
        }
      );
      
      assert.strictEqual(deleteRes.statusCode, 400);
      assert.strictEqual(deleteRes.body.success, false);
    });
    
    it('POST /comments 空评论应该被拒绝', async () => {
      db.resetDbForTest();
      
      const createRes = await makeRequest(
        { method: 'POST', path: '/api/votes' },
        {
          title: '空评论测试',
          options: [{ text: 'A' }]
        }
      );
      
      const voteId = createRes.body.vote.id;
      
      const res = await makeRequest(
        { method: 'POST', path: `/api/votes/${voteId}/comments`, headers: { 'x-voter-id': 'test' } },
        { text: '   ' }
      );
      
      assert.strictEqual(res.statusCode, 400);
      assert.strictEqual(res.body.success, false);
    });
  });
});
