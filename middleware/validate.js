const phonePattern = /^[+\d][\d\s()-]{6,19}$/;

export function validateRegistration(req, res, next) {
  const { fullName, mobileNumber, dateOfBirth, village, playingRole, jerseySize, battingStyle, bowlingStyle } = req.body;
  const missing = ["fullName", "mobileNumber", "dateOfBirth", "village", "playingRole", "jerseySize"].filter((key) => !String(req.body[key] || "").trim());
  if (missing.length) return res.status(400).json({ error: `Missing required fields: ${missing.join(", ")}.` });
  if (!phonePattern.test(mobileNumber)) return res.status(400).json({ error: "Please enter a valid mobile number." });
  if (playingRole === "batting" && !battingStyle || playingRole === "bowling" && !bowlingStyle || playingRole === "all-rounder" && (!battingStyle || !bowlingStyle)) return res.status(400).json({ error: "Please provide the selected batting and bowling styles." });
  req.body = Object.fromEntries(Object.entries(req.body).map(([key, value]) => [key, typeof value === "string" ? value.trim() : value]));
  next();
}
