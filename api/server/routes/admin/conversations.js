const express = require('express');
const { adminConversationService } = require('@librechat/api');

const router = express.Router();

router.get('/stats', async (req, res) => {
  try {
    const stats = await adminConversationService.getConversationStats();
    res.status(200).json(stats);
  } catch {
    res.status(500).json({ message: 'Error fetching conversation stats' });
  }
});

router.get('/', async (req, res) => {
  try {
    const params = {
      search: req.query.search,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
      cursor: req.query.cursor,
      userId: req.query.userId,
      contentSearch: req.query.contentSearch,
    };
    const result = await adminConversationService.listConversations(params);
    res.status(200).json(result);
  } catch {
    res.status(500).json({ message: 'Error listing conversations' });
  }
});

const MAX_READ_MESSAGES = 2000;
const MESSAGE_FIELDS = [
  'messageId',
  'parentMessageId',
  'sender',
  'isCreatedByUser',
  'text',
  'content',
  'files',
  'attachments',
  'model',
  'endpoint',
  'error',
  'unfinished',
  'finish_reason',
  'tokenCount',
  'createdAt',
].join(' ');

/** Read-only view of one conversation and its messages, for any owner. */
router.get('/:conversationId', async (req, res) => {
  try {
    const mongoose = require('mongoose');
    const { Conversation, Message, User } = mongoose.models;
    const { conversationId } = req.params;

    const conversation = await Conversation.findOne({ conversationId })
      .select(
        'conversationId title user endpoint model agent_id createdAt updatedAt isArchived expiredAt',
      )
      .lean();
    if (!conversation) {
      return res.status(404).json({ message: 'Conversation not found' });
    }

    const [messages, total, user] = await Promise.all([
      Message.find({ conversationId })
        .select(MESSAGE_FIELDS)
        .sort({ createdAt: 1, _id: 1 })
        .limit(MAX_READ_MESSAGES)
        .lean(),
      Message.countDocuments({ conversationId }),
      mongoose.Types.ObjectId.isValid(conversation.user)
        ? User.findById(conversation.user).select('name username email').lean()
        : null,
    ]);

    let agentName = null;
    if (conversation.agent_id && mongoose.models.Agent) {
      const agent = await mongoose.models.Agent.findOne({ id: conversation.agent_id })
        .select('name')
        .lean();
      agentName = agent?.name ?? null;
    }

    res.status(200).json({
      conversation: {
        ...conversation,
        _id: undefined,
        agentName,
        user: {
          _id: String(conversation.user),
          name: user?.name ?? null,
          username: user?.username ?? null,
          email: user?.email ?? null,
        },
      },
      messages: messages.map(({ _id, ...m }) => m),
      truncated: total > messages.length,
      total,
    });
  } catch {
    res.status(500).json({ message: 'Error reading conversation' });
  }
});

router.delete('/:conversationId', async (req, res) => {
  try {
    const result = await adminConversationService.deleteConversation(req.params.conversationId);
    res.status(200).json(result);
  } catch (error) {
    res.status(500).json({ message: error.message || 'Error deleting conversation' });
  }
});

module.exports = router;
