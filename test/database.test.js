const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert');
const db = require('../server/database');

function promisify(fn, ...args) {
  return new Promise((resolve) => {
    fn(...args, (result) => {
      resolve(result);
    });
  });
}

describe('数据库模块测试', () => {
  beforeEach(() => {
    db.resetDbForTest();
  });

  describe('创建投票测试', () => {
    it('应该成功创建投票', async () => {
      const voteId = await promisify(db.createVote, {
        title: '测试投票',
        description: '测试描述',
        options: [{ text: '选项A' }, { text: '选项B' }]
      });
      
      assert.ok(voteId, '应该返回投票ID');
      
      const vote = await promisify(db.getVoteById, voteId);
      assert.strictEqual(vote.title, '测试投票');
      assert.strictEqual(vote.description, '测试描述');
      assert.strictEqual(vote.options.length, 2);
      assert.strictEqual(vote.status, 'active');
    });

    it('应该正确设置截止时间', async () => {
      const endTime = new Date(Date.now() + 1000 * 60 * 60);
      
      const voteId = await promisify(db.createVote, {
        title: '带截止时间的投票',
        options: [{ text: 'A' }, { text: 'B' }],
        endTime: endTime.toISOString()
      });
      
      const vote = await promisify(db.getVoteById, voteId);
      assert.ok(vote.endTime <= endTime.getTime() + 1000);
      assert.ok(vote.endTime >= endTime.getTime() - 1000);
    });

    it('默认截止时间应该是24小时后', async () => {
      const now = Date.now();
      
      const voteId = await promisify(db.createVote, {
        title: '默认时间投票',
        options: [{ text: 'A' }, { text: 'B' }]
      });
      
      const vote = await promisify(db.getVoteById, voteId);
      const expectedEndTime = now + 24 * 60 * 60 * 1000;
      assert.ok(vote.endTime <= expectedEndTime + 5000);
      assert.ok(vote.endTime >= expectedEndTime - 5000);
    });
  });

  describe('投票状态校验测试', () => {
    it('投票未开始时应该可以投票', async () => {
      const voteId = await promisify(db.createVote, {
        title: '进行中的投票',
        options: [{ text: 'A' }, { text: 'B' }]
      });
      
      const vote = await promisify(db.getVoteById, voteId);
      const result = await promisify(db.castVote, voteId, vote.options[0].id, 'voter_001');
      
      assert.strictEqual(result.success, true);
      assert.strictEqual(result.message, '投票成功');
    });

    it('截止时间后不应该可以投票', async () => {
      const pastTime = new Date(Date.now() - 1000 * 60);
      
      const voteId = await promisify(db.createVote, {
        title: '已过期投票',
        options: [{ text: 'A' }, { text: 'B' }],
        endTime: pastTime.toISOString()
      });
      
      const vote = await promisify(db.getVoteById, voteId);
      const result = await promisify(db.castVote, voteId, vote.options[0].id, 'voter_001');
      
      assert.strictEqual(result.success, false);
      assert.strictEqual(result.message, '投票已结束');
    });

    it('已关闭的投票不应该可以投票', async () => {
      const voteId = await promisify(db.createVote, {
        title: '测试投票',
        options: [{ text: 'A' }, { text: 'B' }]
      });
      
      const vote = await promisify(db.getVoteById, voteId);
      db.setVoteStatusForTest(voteId, 'closed');
      
      const result = await promisify(db.castVote, voteId, vote.options[0].id, 'voter_001');
      
      assert.strictEqual(result.success, false);
      assert.strictEqual(result.message, '投票已结束');
    });
  });

  describe('重复投票检测测试', () => {
    it('同一个投票者不应该可以重复投票', async () => {
      const voteId = await promisify(db.createVote, {
        title: '测试投票',
        options: [{ text: 'A' }, { text: 'B' }]
      });
      
      const vote = await promisify(db.getVoteById, voteId);
      
      const result1 = await promisify(db.castVote, voteId, vote.options[0].id, 'voter_dup');
      assert.strictEqual(result1.success, true);
      
      const result2 = await promisify(db.castVote, voteId, vote.options[1].id, 'voter_dup');
      assert.strictEqual(result2.success, false);
      assert.strictEqual(result2.message, '您已经投过票了');
    });

    it('不同投票者应该可以正常投票', async () => {
      const voteId = await promisify(db.createVote, {
        title: '测试投票',
        options: [{ text: 'A' }, { text: 'B' }]
      });
      
      const vote = await promisify(db.getVoteById, voteId);
      
      const result1 = await promisify(db.castVote, voteId, vote.options[0].id, 'voter_a');
      assert.strictEqual(result1.success, true);
      
      const result2 = await promisify(db.castVote, voteId, vote.options[0].id, 'voter_b');
      assert.strictEqual(result2.success, true);
    });

    it('无效的投票者ID应该被拒绝', async () => {
      const voteId = await promisify(db.createVote, {
        title: '测试投票',
        options: [{ text: 'A' }, { text: 'B' }]
      });
      
      const vote = await promisify(db.getVoteById, voteId);
      const result = await promisify(db.castVote, voteId, vote.options[0].id, '');
      
      assert.strictEqual(result.success, false);
      assert.strictEqual(result.message, '无效的投票者ID');
    });
  });

  describe('投票统计测试', () => {
    it('应该正确统计投票结果', async () => {
      const voteId = await promisify(db.createVote, {
        title: '测试投票',
        options: [{ text: 'A' }, { text: 'B' }, { text: 'C' }]
      });
      
      const vote = await promisify(db.getVoteById, voteId);
      const opts = vote.options;
      
      await promisify(db.castVote, voteId, opts[0].id, 'voter_stat_1');
      await promisify(db.castVote, voteId, opts[0].id, 'voter_stat_2');
      await promisify(db.castVote, voteId, opts[1].id, 'voter_stat_3');
      
      const updatedVote = await promisify(db.getVoteById, voteId);
      
      assert.strictEqual(updatedVote.totalVotes, 3);
      assert.strictEqual(updatedVote.options[0].votes, 2);
      assert.strictEqual(updatedVote.options[1].votes, 1);
      assert.strictEqual(updatedVote.options[2].votes, 0);
    });

    it('应该正确计算百分比', async () => {
      const voteId = await promisify(db.createVote, {
        title: '测试投票',
        options: [{ text: 'A' }, { text: 'B' }]
      });
      
      const vote = await promisify(db.getVoteById, voteId);
      const opts = vote.options;
      
      await promisify(db.castVote, voteId, opts[0].id, 'voter_pct_1');
      await promisify(db.castVote, voteId, opts[0].id, 'voter_pct_2');
      await promisify(db.castVote, voteId, opts[1].id, 'voter_pct_3');
      await promisify(db.castVote, voteId, opts[1].id, 'voter_pct_4');
      
      const updatedVote = await promisify(db.getVoteById, voteId);
      
      assert.strictEqual(updatedVote.totalVotes, 4);
      const pct0 = (updatedVote.options[0].votes / updatedVote.totalVotes) * 100;
      const pct1 = (updatedVote.options[1].votes / updatedVote.totalVotes) * 100;
      assert.strictEqual(pct0, 50);
      assert.strictEqual(pct1, 50);
    });
  });

  describe('checkAndUpdateVoteStatus 测试', () => {
    it('应该正确更新已过期投票的状态', async () => {
      const pastTime = new Date(Date.now() - 1000 * 60);
      
      const expiredVoteId = await promisify(db.createVote, {
        title: '已过期投票',
        options: [{ text: 'A' }, { text: 'B' }],
        endTime: pastTime.toISOString()
      });
      
      const activeVoteId = await promisify(db.createVote, {
        title: '进行中投票',
        options: [{ text: 'A' }, { text: 'B' }]
      });
      
      const updatedVotes = await promisify(db.checkAndUpdateVoteStatus);
      
      assert.strictEqual(updatedVotes.length, 1);
      assert.strictEqual(updatedVotes[0].id, expiredVoteId);
      assert.strictEqual(updatedVotes[0].status, 'closed');
      
      const activeVote = await promisify(db.getVoteById, activeVoteId);
      assert.strictEqual(activeVote.status, 'active');
    });

    it('没有过期投票时应该返回空数组', async () => {
      await promisify(db.createVote, {
        title: '进行中投票',
        options: [{ text: 'A' }, { text: 'B' }]
      });
      
      const updatedVotes = await promisify(db.checkAndUpdateVoteStatus);
      assert.strictEqual(updatedVotes.length, 0);
    });
  });

  describe('选项有效性测试', () => {
    it('无效的选项ID应该被拒绝', async () => {
      const voteId = await promisify(db.createVote, {
        title: '测试投票',
        options: [{ text: 'A' }, { text: 'B' }]
      });
      
      const result = await promisify(db.castVote, voteId, 'invalid_option', 'voter_001');
      assert.strictEqual(result.success, false);
      assert.strictEqual(result.message, '无效的选项');
    });

    it('投票不存在时应该返回错误', async () => {
      const result = await promisify(db.castVote, 'non_existent_vote', 'opt_0', 'voter_001');
      assert.strictEqual(result.success, false);
      assert.strictEqual(result.message, '投票不存在');
    });
  });

  describe('getAllActiveVotes 测试', () => {
    it('应该只返回进行中的投票', async () => {
      const pastTime = new Date(Date.now() - 1000 * 60);
      
      await promisify(db.createVote, {
        title: '已过期',
        options: [{ text: 'A' }, { text: 'B' }],
        endTime: pastTime.toISOString()
      });
      
      await promisify(db.createVote, {
        title: '进行中1',
        options: [{ text: 'A' }, { text: 'B' }]
      });
      
      await promisify(db.createVote, {
        title: '进行中2',
        options: [{ text: 'A' }, { text: 'B' }]
      });
      
      const activeVotes = await promisify(db.getAllActiveVotes);
      
      assert.strictEqual(activeVotes.length, 2);
      const titles = activeVotes.map(v => v.title);
      assert.ok(titles.includes('进行中1'));
      assert.ok(titles.includes('进行中2'));
      assert.ok(!titles.includes('已过期'));
    });
  });

  describe('二次投票功能测试', () => {
    it('应该允许修改已投的票', async () => {
      const voteId = await promisify(db.createVote, {
        title: '修改投票测试',
        options: [{ text: '选项A' }, { text: '选项B' }]
      });
      
      const vote = await promisify(db.getVoteById, voteId);
      const optionA = vote.options[0].id;
      const optionB = vote.options[1].id;
      
      const result1 = await promisify(db.castVote, voteId, optionA, 'voter_change_1');
      assert.strictEqual(result1.success, true);
      assert.strictEqual(result1.message, '投票成功');
      
      const voteAfterFirst = await promisify(db.getVoteById, voteId);
      assert.strictEqual(voteAfterFirst.options[0].votes, 1);
      assert.strictEqual(voteAfterFirst.options[1].votes, 0);
      assert.strictEqual(voteAfterFirst.totalVotes, 1);
      
      const result2 = await promisify(db.castVote, voteId, optionB, 'voter_change_1');
      assert.strictEqual(result2.success, true);
      assert.strictEqual(result2.message, '投票已更新');
      
      const voteAfterSecond = await promisify(db.getVoteById, voteId);
      assert.strictEqual(voteAfterSecond.options[0].votes, 0);
      assert.strictEqual(voteAfterSecond.options[1].votes, 1);
      assert.strictEqual(voteAfterSecond.totalVotes, 1);
    });

    it('getVoterVote 应该返回当前投票', async () => {
      const voteId = await promisify(db.createVote, {
        title: '获取投票测试',
        options: [{ text: '选项A' }, { text: '选项B' }]
      });
      
      const vote = await promisify(db.getVoteById, voteId);
      const optionA = vote.options[0].id;
      const optionB = vote.options[1].id;
      
      let myVote = await promisify(db.getVoterVote, voteId, 'voter_get_1');
      assert.strictEqual(myVote, null);
      
      await promisify(db.castVote, voteId, optionA, 'voter_get_1');
      myVote = await promisify(db.getVoterVote, voteId, 'voter_get_1');
      assert.ok(myVote);
      assert.strictEqual(myVote.optionId, optionA);
      assert.ok(!myVote.updatedAt);
      
      await promisify(db.castVote, voteId, optionB, 'voter_get_1');
      myVote = await promisify(db.getVoterVote, voteId, 'voter_get_1');
      assert.strictEqual(myVote.optionId, optionB);
      assert.ok(myVote.updatedAt);
      assert.strictEqual(myVote.previousOption, optionA);
    });

    it('修改投票应该记录 previousOption', async () => {
      const voteId = await promisify(db.createVote, {
        title: '记录历史测试',
        options: [{ text: '选项A' }, { text: '选项B' }, { text: '选项C' }]
      });
      
      const vote = await promisify(db.getVoteById, voteId);
      
      await promisify(db.castVote, voteId, vote.options[0].id, 'voter_history_1');
      await promisify(db.castVote, voteId, vote.options[1].id, 'voter_history_1');
      
      const myVote = await promisify(db.getVoterVote, voteId, 'voter_history_1');
      assert.strictEqual(myVote.previousOption, vote.options[0].id);
    });
  });

  describe('评论功能测试', () => {
    it('应该可以添加评论', async () => {
      const voteId = await promisify(db.createVote, {
        title: '评论测试',
        options: [{ text: '选项A' }, { text: '选项B' }]
      });
      
      const comment = await promisify(db.addComment, voteId, 'voter_comment_1', '测试评论内容');
      
      assert.ok(comment.id);
      assert.strictEqual(comment.voterId, 'voter_comment_1');
      assert.strictEqual(comment.text, '测试评论内容');
      assert.ok(comment.createdAt);
    });

    it('应该可以获取评论列表', async () => {
      const voteId = await promisify(db.createVote, {
        title: '评论列表测试',
        options: [{ text: '选项A' }]
      });
      
      await promisify(db.addComment, voteId, 'voter_c1', '第一条评论');
      await promisify(db.addComment, voteId, 'voter_c2', '第二条评论');
      
      const comments = await promisify(db.getCommentsByVoteId, voteId);
      assert.strictEqual(comments.length, 2);
      assert.strictEqual(comments[0].text, '第二条评论');
      assert.strictEqual(comments[1].text, '第一条评论');
    });

    it('应该可以删除自己的评论', async () => {
      const voteId = await promisify(db.createVote, {
        title: '删除评论测试',
        options: [{ text: '选项A' }]
      });
      
      const comment = await promisify(db.addComment, voteId, 'voter_del_1', '要删除的评论');
      
      const result = await promisify(db.deleteComment, voteId, comment.id, 'voter_del_1');
      assert.strictEqual(result.success, true);
      
      const comments = await promisify(db.getCommentsByVoteId, voteId);
      assert.strictEqual(comments.length, 0);
    });

    it('不应该可以删除他人的评论', async () => {
      const voteId = await promisify(db.createVote, {
        title: '权限测试',
        options: [{ text: '选项A' }]
      });
      
      const comment = await promisify(db.addComment, voteId, 'voter_owner', '我的评论');
      
      const result = await promisify(db.deleteComment, voteId, comment.id, 'voter_other');
      assert.strictEqual(result.success, false);
      assert.strictEqual(result.message, '无权限删除此评论');
      
      const comments = await promisify(db.getCommentsByVoteId, voteId);
      assert.strictEqual(comments.length, 1);
    });

    it('空评论应该被拒绝', async () => {
      const voteId = await promisify(db.createVote, {
        title: '空评论测试',
        options: [{ text: '选项A' }]
      });
      
      const result = await promisify(db.addComment, voteId, 'voter_empty', '   ');
      assert.strictEqual(result.success, false);
      assert.strictEqual(result.message, '评论内容不能为空');
    });

    it('不存在的投票不能添加评论', async () => {
      const result = await promisify(db.addComment, 'non_existent', 'voter_x', '评论');
      assert.strictEqual(result.success, false);
      assert.strictEqual(result.message, '投票不存在');
    });

    it('无效投票者ID不能添加评论', async () => {
      const voteId = await promisify(db.createVote, {
        title: '测试',
        options: [{ text: 'A' }]
      });
      
      const result = await promisify(db.addComment, voteId, 'a', '评论');
      assert.strictEqual(result.success, false);
      assert.strictEqual(result.message, '无效的投票者ID');
    });
  });
});
