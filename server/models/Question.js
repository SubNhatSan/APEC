const mongoose = require('mongoose');
const { model } = require('../db/collection');

const QuestionSchema = new mongoose.Schema({
    questionText: { type: String, required: true }, 
    topic: { type: String, default: 'Khác' },
    options: [{ type: String, required: true }],  
    correctAnswer: { type: String, required: true },
    explanation: { type: String, default: '' },
    difficulty: { type: String, default: 'easy' },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    reportsCount: { type: Number, default: 0 },
    isReported: { type: Boolean, default: false }
}, { timestamps: true });

module.exports = model('Question', QuestionSchema);