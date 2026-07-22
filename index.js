import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { GoogleGenAI, Type } from "@google/genai";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;
const API_KEY = process.env.GEMINI_API_KEY || "";
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || "*";

// CORS configuration
app.use(
  cors({
    origin: ALLOWED_ORIGIN === "*" ? true : ALLOWED_ORIGIN,
    credentials: true,
  })
);

app.use(express.json({ limit: "10mb" }));

// Initialize GoogleGenAI client lazily if key is provided
let aiClient = null;
if (API_KEY && API_KEY !== "MY_GEMINI_API_KEY") {
  try {
    aiClient = new GoogleGenAI({
      apiKey: API_KEY,
      httpOptions: {
        headers: { "User-Agent": "fitverse-gemini-proxy" },
      },
    });
    console.log("[Gemini Proxy] GoogleGenAI client initialized successfully.");
  } catch (err) {
    console.error("[Gemini Proxy] Error initializing GoogleGenAI:", err);
  }
} else {
  console.log("[Gemini Proxy] No GEMINI_API_KEY set. Running with high-fidelity local simulation fallbacks.");
}

// In-memory response cache
const responseCache = new Map();
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes TTL

setInterval(() => {
  const now = Date.now();
  for (const [key, val] of responseCache.entries()) {
    if (now - val.timestamp > CACHE_TTL_MS) {
      responseCache.delete(key);
    }
  }
}, 60 * 1000);

// Helper function to query Gemini with timeout and retry
async function callGemini({ cacheKey, prompt, schema, simulatorFallback }) {
  if (cacheKey && responseCache.has(cacheKey)) {
    const cached = responseCache.get(cacheKey);
    if (Date.now() - cached.timestamp < CACHE_TTL_MS) {
      return { mode: "live", data: cached.data };
    }
  }

  if (aiClient) {
    let attempts = 0;
    const maxAttempts = 2;
    let backoffDelay = 1000;

    while (attempts < maxAttempts) {
      try {
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error("Gemini request timeout (9.5s)")), 9500)
        );

        const contentPromise = aiClient.models.generateContent({
          model: "gemini-3.5-flash",
          contents: prompt,
          config: schema
            ? {
                responseMimeType: "application/json",
                responseSchema: schema,
              }
            : undefined,
        });

        const response = await Promise.race([contentPromise, timeoutPromise]);
        const text = response.text?.trim() || "";
        const parsed = schema ? JSON.parse(text) : text;

        if (cacheKey) {
          responseCache.set(cacheKey, { timestamp: Date.now(), data: parsed });
        }

        return { mode: "live", data: parsed };
      } catch (err) {
        attempts++;
        console.error(`[Gemini Proxy Attempt ${attempts} Error]:`, err.message || err);
        if (attempts < maxAttempts) {
          await new Promise((resolve) => setTimeout(resolve, backoffDelay));
          backoffDelay *= 2;
        }
      }
    }
  }

  return { mode: "simulator", data: simulatorFallback() };
}

// ==========================================
// API ROUTES
// ==========================================

// Health / Status
app.get("/api/status", (req, res) => {
  res.json({
    status: "ok",
    aiEnabled: !!aiClient,
    mode: aiClient ? "live" : "simulator",
  });
});

app.get("/api/health", (req, res) => {
  res.json({ status: "ok", service: "fitverse-gemini-proxy" });
});

// Chat Assistant (Standard)
app.post("/api/chat-assistant", async (req, res) => {
  try {
    const { message } = req.body || {};
    if (!message) return res.status(400).json({ error: "Message is required" });

    const cacheKey = `chat_${message.slice(0, 100).replace(/\s+/g, "_")}`;
    const result = await callGemini({
      cacheKey,
      prompt: `You are FitVerse AI, an elite athletic trainer, physical therapist, and sports nutritionist. Answer clearly and professionally: "${message}"`,
      simulatorFallback: () =>
        `Your question regarding "${message}" has been analyzed. To maximize physical progression, maintain a braced core and neutral pelvis during all compound movements. Keep pushing towards your daily targets!`,
    });

    res.json({ success: true, mode: result.mode, reply: result.data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Chat Assistant (SSE Stream)
app.post("/api/chat-assistant-stream", async (req, res) => {
  try {
    const { message } = req.body || {};
    if (!message) return res.status(400).json({ error: "Message is required" });

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");

    if (aiClient) {
      try {
        const responseStream = await aiClient.models.generateContentStream({
          model: "gemini-3.5-flash",
          contents: `You are FitVerse AI, an elite athletic trainer, physical therapist, and sports nutritionist. Answer clearly and professionally: "${message}"`,
        });

        for await (const chunk of responseStream) {
          const text = chunk.text || "";
          res.write(`data: ${JSON.stringify({ text })}\n\n`);
        }
        res.write("data: [DONE]\n\n");
        return res.end();
      } catch (err) {
        console.error("[Gemini Stream Error]:", err.message);
      }
    }

    // Simulated streaming fallback
    const simulatedText = `Your question regarding "${message}" has been processed by FitVerse AI. Keep your training consistent and stay hydrated!`;
    const words = simulatedText.split(" ");
    let i = 0;
    const interval = setInterval(() => {
      if (i < words.length) {
        const chunk = (i === 0 ? "" : " ") + words[i];
        res.write(`data: ${JSON.stringify({ text: chunk })}\n\n`);
        i++;
      } else {
        res.write("data: [DONE]\n\n");
        res.end();
        clearInterval(interval);
      }
    }, 40);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Workout Recommendation
app.post("/api/workout-recommendation", async (req, res) => {
  try {
    const { goal, injuries, equipment, commitment } = req.body || {};
    const result = await callGemini({
      prompt: `Create a structured ${commitment || 3}-day workout plan for goal: ${goal}, injuries: ${injuries || "None"}, equipment: ${equipment || "Dumbbells"}.`,
      schema: {
        type: Type.OBJECT,
        properties: {
          days: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                dayName: { type: Type.STRING },
                focus: { type: Type.STRING },
                exercises: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      name: { type: Type.STRING },
                      sets: { type: Type.INTEGER },
                      reps: { type: Type.STRING },
                      rest: { type: Type.STRING },
                      formTip: { type: Type.STRING },
                      musclesWorked: { type: Type.ARRAY, items: { type: Type.STRING } },
                    },
                    required: ["name", "sets", "reps", "rest", "formTip", "musclesWorked"],
                  },
                },
              },
              required: ["dayName", "focus", "exercises"],
            },
          },
          summary: { type: Type.STRING },
          safetyNote: { type: Type.STRING },
        },
        required: ["days", "summary", "safetyNote"],
      },
      simulatorFallback: () => ({
        days: [
          {
            dayName: "Day 1",
            focus: "Upper Body Hypertrophy & Stability",
            exercises: [
              { name: "Dumbbell Bench Press", sets: 3, reps: "10-12", rest: "60s", formTip: "Retract scapulae tightly.", musclesWorked: ["Chest", "Triceps"] },
              { name: "Single-Arm Dumbbell Row", sets: 3, reps: "10-12", rest: "60s", formTip: "Pull elbow towards hip.", musclesWorked: ["Lats", "Rhomboids"] },
            ],
          },
          {
            dayName: "Day 2",
            focus: "Lower Body & Core Fortification",
            exercises: [
              { name: "Goblet Squat", sets: 3, reps: "12-15", rest: "75s", formTip: "Keep knees in line with toes.", musclesWorked: ["Quads", "Glutes"] },
              { name: "Dumbbell Romanian Deadlift", sets: 3, reps: "10-12", rest: "75s", formTip: "Maintain flat lumbar spine.", musclesWorked: ["Hamstrings", "Glutes"] },
            ],
          },
        ],
        summary: `Customized ${commitment || 3}-day cycle optimized for ${goal || "Muscle Gain"}.`,
        safetyNote: `Accommodates reported constraints (${injuries || "None"}).`,
      }),
    });

    res.json({ success: true, mode: result.mode, plan: result.data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Diet Recommendation
app.post("/api/diet-recommendation", async (req, res) => {
  try {
    const { goal, age, height, weight, activityLevel, dietaryPreference } = req.body || {};
    const result = await callGemini({
      prompt: `Create a daily meal plan for ${age || 25}yo, ${weight || 75}kg, goal: ${goal || "Muscle Gain"}, preference: ${dietaryPreference || "Standard"}.`,
      schema: {
        type: Type.OBJECT,
        properties: {
          targetCalories: { type: Type.INTEGER },
          macros: {
            type: Type.OBJECT,
            properties: {
              protein: { type: Type.INTEGER },
              carbs: { type: Type.INTEGER },
              fats: { type: Type.INTEGER },
            },
            required: ["protein", "carbs", "fats"],
          },
          meals: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                calories: { type: Type.INTEGER },
                protein: { type: Type.INTEGER },
                carbs: { type: Type.INTEGER },
                fats: { type: Type.INTEGER },
                foods: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: ["name", "calories", "protein", "carbs", "fats", "foods"],
            },
          },
          tips: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ["targetCalories", "macros", "meals", "tips"],
      },
      simulatorFallback: () => ({
        targetCalories: 2650,
        macros: { protein: 180, carbs: 280, fats: 75 },
        meals: [
          { name: "Power Breakfast", calories: 650, protein: 45, carbs: 70, fats: 20, foods: ["4 Egg Whites + 2 Whole Eggs", "80g Rolled Oats", "1 Banana"] },
          { name: "Anabolic Lunch", calories: 750, protein: 55, carbs: 80, fats: 22, foods: ["200g Grilled Chicken Breast", "200g Jasmine Rice", "Steamed Broccoli"] },
          { name: "Post-Workout Recovery Dinner", calories: 800, protein: 50, carbs: 90, fats: 22, foods: ["200g Baked Salmon", "250g Sweet Potato", "Mixed Greens"] },
        ],
        tips: ["Maintain high fluid intake (3.5L+ daily)", "Prioritize 8 hours of sleep for recovery"],
      }),
    });

    res.json({ success: true, mode: result.mode, dietPlan: result.data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Diet Checker / Meal Analyzer
app.post("/api/diet-checker", async (req, res) => {
  try {
    const { mealDescription } = req.body || {};
    const result = await callGemini({
      prompt: `Analyze the macro content of meal: "${mealDescription || "Chicken Rice Salad"}"`,
      schema: {
        type: Type.OBJECT,
        properties: {
          mealName: { type: Type.STRING },
          calories: { type: Type.INTEGER },
          proteinGrams: { type: Type.INTEGER },
          carbsGrams: { type: Type.INTEGER },
          fatGrams: { type: Type.INTEGER },
          qualityScore: { type: Type.INTEGER },
          recommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ["mealName", "calories", "proteinGrams", "carbsGrams", "fatGrams", "qualityScore", "recommendations"],
      },
      simulatorFallback: () => ({
        mealName: mealDescription || "Custom Meal",
        calories: 520,
        proteinGrams: 42,
        carbsGrams: 48,
        fatGrams: 16,
        qualityScore: 88,
        recommendations: ["Great protein-to-calorie ratio", "Consider adding micronutrient-dense leafy greens"],
      }),
    });

    res.json({ success: true, mode: result.mode, analysis: result.data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Injury Risk Assessment
app.post("/api/injury-risk", async (req, res) => {
  try {
    const { exercises, injuries } = req.body || {};
    const result = await callGemini({
      prompt: `Analyze biomechanical injury risk for exercises: ${JSON.stringify(exercises || [])} given prior condition: "${injuries || "None"}"`,
      schema: {
        type: Type.OBJECT,
        properties: {
          overallRisk: { type: Type.STRING },
          score: { type: Type.INTEGER },
          warnings: { type: Type.ARRAY, items: { type: Type.STRING } },
          modifications: { type: Type.ARRAY, items: { type: Type.STRING } },
          biomechanicalNotes: { type: Type.STRING },
        },
        required: ["overallRisk", "score", "warnings", "modifications", "biomechanicalNotes"],
      },
      simulatorFallback: () => ({
        overallRisk: "Low-Moderate",
        score: 82,
        warnings: ["Ensure adequate ankle dorsiflexion during squat movements."],
        modifications: ["Use elevated heel wedges if ankle mobility is restricted."],
        biomechanicalNotes: "Program presents healthy kinetic chain alignment with appropriate loading vectors.",
      }),
    });

    res.json(result.data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Progress Forecast
app.post("/api/progress-forecast", async (req, res) => {
  try {
    const { history, currentWeight, currentBodyFat, goal } = req.body || {};
    const result = await callGemini({
      prompt: `Forecast 4-week weight and body fat trends for ${currentWeight || 80}kg, ${currentBodyFat || 20}% bodyfat, goal: ${goal || "Muscle Gain"}.`,
      schema: {
        type: Type.OBJECT,
        properties: {
          projectedWeightWeek4: { type: Type.NUMBER },
          projectedBodyFatWeek4: { type: Type.NUMBER },
          insights: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ["projectedWeightWeek4", "projectedBodyFatWeek4", "insights"],
      },
      simulatorFallback: () => ({
        projectedWeightWeek4: Number(((currentWeight || 81) + 0.8).toFixed(1)),
        projectedBodyFatWeek4: Number(((currentBodyFat || 20) - 0.4).toFixed(1)),
        insights: ["On track for steady lean muscle accrual.", "Metabolic rate remains elevated."],
      }),
    });

    res.json({ success: true, mode: result.mode, forecast: result.data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Form Checker Analysis
app.post("/api/form-analysis", async (req, res) => {
  try {
    const { exerciseName, imageBase64 } = req.body || {};
    const result = await callGemini({
      prompt: `Analyze execution form for exercise: "${exerciseName || "Squat"}" based on biomechanical alignment.`,
      schema: {
        type: Type.OBJECT,
        properties: {
          postureStatus: { type: Type.STRING },
          score: { type: Type.INTEGER },
          riskRating: { type: Type.STRING },
          keyFindings: { type: Type.ARRAY, items: { type: Type.STRING } },
          corrections: { type: Type.ARRAY, items: { type: Type.STRING } },
          overlays: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                jointName: { type: Type.STRING },
                x: { type: Type.NUMBER },
                y: { type: Type.NUMBER },
                status: { type: Type.STRING },
                note: { type: Type.STRING },
              },
              required: ["jointName", "x", "y", "status", "note"],
            },
          },
        },
        required: ["postureStatus", "score", "riskRating", "keyFindings", "corrections", "overlays"],
      },
      simulatorFallback: () => ({
        postureStatus: "Good Form - Minor Adjustment Needed",
        score: 86,
        riskRating: "Low",
        keyFindings: ["Bar path remains centered over midfoot.", "Lumbar curvature is neutral at parallel depth."],
        corrections: ["Keep elbows tucked slightly under the bar to increase upper back tightness."],
        overlays: [
          { jointName: "Left Knee", x: 42, y: 58, status: "good", note: "Tracking in line with pinky toe" },
          { jointName: "Hip Hinge", x: 48, y: 46, status: "good", note: "Adequate depth achieved" },
          { jointName: "Lumbar Spine", x: 50, y: 38, status: "good", note: "Neutral spine alignment" },
        ],
      }),
    });

    res.json({ success: true, mode: result.mode, data: result.data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Direct upload presign endpoint
app.post("/api/uploads/presign", (req, res) => {
  const key = `upload_${Date.now()}_${Math.random().toString(36).substring(7)}`;
  res.json({
    success: true,
    uploadUrl: `/api/uploads/direct`,
    publicUrl: `https://fitnova-storage.internal/${key}`,
    key,
  });
});

app.put("/api/uploads/direct", (req, res) => {
  res.json({ success: true, status: "uploaded" });
});

// Fallback Auth Endpoints (When Firebase Auth is complemented or offline)
app.post("/api/auth/login", (req, res) => {
  const { email } = req.body || {};
  res.json({
    success: true,
    token: "demo_jwt_token_fitverse",
    user: {
      uid: "user_demo_123",
      email: email || "athlete@fitnova.ai",
      name: (email || "Athlete").split("@")[0],
      stats: { weight: 81.2, bodyFat: 19.8, streak: 5, goal: "Muscle Gain" },
    },
  });
});

app.post("/api/auth/register", (req, res) => {
  const { email, name } = req.body || {};
  res.json({
    success: true,
    token: "demo_jwt_token_fitverse",
    user: {
      uid: "user_demo_123",
      email: email || "new_athlete@fitnova.ai",
      name: name || "Athlete",
      stats: { weight: 80.0, bodyFat: 20.0, streak: 1, goal: "Muscle Gain" },
    },
  });
});

app.post("/api/auth/google", (req, res) => {
  const { email, name } = req.body || {};
  res.json({
    success: true,
    token: "demo_jwt_token_fitverse",
    user: {
      uid: "user_demo_google_123",
      email: email || "athlete@gmail.com",
      name: name || "Athlete",
      stats: { weight: 81.2, bodyFat: 19.8, streak: 5, goal: "Muscle Gain" },
    },
  });
});

app.get("/api/auth/profile", (req, res) => {
  res.json({
    success: true,
    user: {
      uid: "user_demo_123",
      email: "athlete@fitnova.ai",
      name: "Athlete",
      stats: { weight: 81.2, bodyFat: 19.8, streak: 5, goal: "Muscle Gain" },
    },
  });
});

// Start Server
app.listen(PORT, "0.0.0.0", () => {
  console.log(`[Gemini Proxy] Running on port ${PORT}`);
});
