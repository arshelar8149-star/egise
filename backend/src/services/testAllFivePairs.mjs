import mongoose from 'file:///c:/Users/arshe/drug-interaction-platform/backend/node_modules/mongoose/index.js';
import { DDInterInteractionModel } from 'file:///c:/Users/arshe/drug-interaction-platform/backend/src/models/ddinterInteraction.js';
import { DailyMedEvidenceModel } from 'file:///c:/Users/arshe/drug-interaction-platform/backend/src/models/dailyMedEvidence.js';
import { extractEvidenceUnits, textMentionsDrug, isTableDump, cleanClinicalText } from 'file:///c:/Users/arshe/drug-interaction-platform/backend/src/services/evidenceCategoryEngine.js';

await mongoose.connect(process.env.MONGODB_URI);

const daily = await DailyMedEvidenceModel.find({ ingredientRxNormCui: { $in: ['12250576', '12253982', '12252132', '12253984', '12250428', '12253390'] } }).lean();

const testPairs = [
  { drugA: 'simvastatin', cuiA: '12250576', drugB: 'amiodarone', cuiB: '12250428', name: 'Simvastatin + Amiodarone' },
  { drugA: 'simvastatin', cuiA: '12250576', drugB: 'verapamil', cuiB: '12253982', name: 'Simvastatin + Verapamil' },
  { drugA: 'simvastatin', cuiA: '12250576', drugB: 'gemfibrozil', cuiB: '12252132', name: 'Simvastatin + Gemfibrozil' },
  { drugA: 'simvastatin', cuiA: '12250576', drugB: 'warfarin', cuiB: '12253984', name: 'Simvastatin + Warfarin' },
  { drugA: 'simvastatin', cuiA: '12250576', drugB: 'amlodipine', cuiB: '12253390', name: 'Simvastatin + Amlodipine' },
];

for (const p of testPairs) {
  console.log(`\n=================== ${p.name.toUpperCase()} ===================`);
  const ddinter = await DDInterInteractionModel.findOne({
    $or: [
      { drugA: new RegExp('^' + p.drugA + '$', 'i'), drugB: new RegExp('^' + p.drugB + '$', 'i') },
      { drugA: new RegExp('^' + p.drugB + '$', 'i'), drugB: new RegExp('^' + p.drugA + '$', 'i') },
    ],
    isActive: true,
  }).lean();

  const { directUnits, allUnits } = extractEvidenceUnits(daily, p.drugA, p.drugB);
  console.log(`DDInter Level: ${ddinter ? ddinter.level : 'None'} | Direct Units: ${directUnits.length}`);
  
  // Test Action
  const directActions = directUnits.filter(u => 
    !isTableDump(u.text) &&
    (/\b(should not exceed|do not exceed|not exceed|dose of|maximum dose|avoid|contraindicated|suspend|discontinue|limit|adjust dose|inr)\b/i.test(u.text) ||
    /\b(should not exceed|do not exceed|dose of|limit)\b/i.test(u.context || ''))
  );

  const scored = [];
  for (const unit of directActions) {
    let s = 0;
    const inText = textMentionsDrug(unit.text, p.drugB);
    const inContext = unit.context && textMentionsDrug(unit.context, p.drugB);

    if (inText) s += 10;
    else if (inContext) s += 5;

    if (textMentionsDrug(unit.text.slice(0, 60), p.drugB)) s += 8;

    if (/\b(?:contraindicated|concomitant use.*contraindicated|do not use)\b/i.test(unit.text)) {
      s += 20;
    }

    if (/\b(?:do not exceed|should not exceed|not exceed)\b.*?\b\d+\s*mg\b/i.test(unit.text)) {
      s += 12;
    }

    if (/\b(?:obtain an inr|inr before|prothrombin time)\b/i.test(unit.text)) {
      s += 15;
    }

    if (/2\.5|dosage modifications|2\./i.test(unit.sourceSection)) s += 4;
    if (unit.text.length < 150) s += 5;

    if (/patients taking[\s\S]*patients taking/i.test(unit.context || '') || /patients taking[\s\S]*patients taking/i.test(unit.text)) {
      s -= 15;
    }

    scored.push({ s, unit });
  }

  scored.sort((a, b) => b.s - a.s);
  const bestAction = scored[0]?.unit;
  console.log('Best Action Unit:', bestAction ? `[${bestAction.sourceSection}] ${bestAction.text}` : 'None');
}

await mongoose.disconnect();
