import Registration from "../models/Registration.js";
import RegistrationCounter from "../models/RegistrationCounter.js";

const COUNTER_ID = "registrationNumber";

export async function allocateRegistrationNumber(session) {
  await ensureRegistrationNumbers();
  const counter = await RegistrationCounter.findOneAndUpdate(
    { _id: COUNTER_ID },
    { $inc: { sequence: 1 } },
    { upsert: true, new: true, setDefaultsOnInsert: true, ...(session ? { session } : {}) },
  );
  return counter.sequence;
}

export async function ensureRegistrationNumbers() {
  const highestAssigned = await Registration.findOne({
    registrationNumber: { $exists: true, $ne: null },
  })
    .sort({ registrationNumber: -1 })
    .select("registrationNumber")
    .lean();

  await RegistrationCounter.findOneAndUpdate(
    { _id: COUNTER_ID },
    { $max: { sequence: highestAssigned?.registrationNumber || 0 } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );

  const missing = await Registration.find({
    $or: [
      { registrationNumber: { $exists: false } },
      { registrationNumber: null },
    ],
  })
    .sort({ createdAt: 1, _id: 1 })
    .select("_id")
    .lean();

  for (const record of missing) {
    const counter = await RegistrationCounter.findOneAndUpdate(
      { _id: COUNTER_ID },
      { $inc: { sequence: 1 } },
      { new: true },
    );
    if (!counter) continue;
    await Registration.updateOne(
      {
        _id: record._id,
        $or: [
          { registrationNumber: { $exists: false } },
          { registrationNumber: null },
        ],
      },
      { $set: { registrationNumber: counter.sequence } },
    );
  }
}
