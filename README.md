# Scanom — Mobile-Based Plant Disease Detection & Spatial Risk Forecasting System

**Scanom** is a React Native (Expo SDK 58) + Python FastAPI + Supabase PostGIS system for detecting Tomato and Banana leaf diseases using **EfficientNetV2B0**, forecasting outbreak spread radii using a **15-rule Mamdani Fuzzy Logic Engine (`scikit-fuzzy`)** + **Open-Meteo Weather API**, and generating treatment guides with **Google Gemini 2.5 Flash**.

> **For full technical implementation details, exact ML training parameters, epoch logs, Fuzzy Logic equations, and Chapter 3 thesis notes, read [`IMPLEMENTATION_GUIDE.md`](./IMPLEMENTATION_GUIDE.md).**

---

## Repository Structure

- `scanom-app/` — Mobile frontend (React Native, TypeScript, Expo SDK 58, `expo-router`, `react-native-maps`).
- `scanom-backend/` — Python FastAPI server (EfficientNetV2B0 TFLite/Keras inference, Mamdani Fuzzy Logic, Open-Meteo, Gemini 2.5 Flash, Supabase PostGIS).
- `ml/` — Offline dataset merging (`merge_datasets.py`), 70/15/15 stratified split (`split_dataset.py`), two-phase training (`train.py`), and TFLite export (`export_tflite.py`).
- `Ubuntu Train logs/` — Full terminal training logs from Rounds 1–4 (`99.32%` test accuracy on `11,105` held-out test images) and TFLite export logs.
- `IMPLEMENTATION_GUIDE.md` — Complete technical walkthrough of every module and Chapter 3 alignment notes.

---

## Cloning & Running on MacBook Air M2 (8GB RAM)

### 1. Clone the Repository
```bash
git clone <your-repo-url>
cd Scanom
```

### 2. Mobile App Setup (`scanom-app/`) — Recommended Mode on MacBook M2 8GB
Because the live FastAPI backend is already hosted on **Railway**, you do **not** need to run Python/TensorFlow locally on your MacBook just to run or demo the mobile app.

1. Create `scanom-app/.env` (copy from `scanom-app/.env.example`) and set your Railway URL and Supabase keys:
   ```env
   EXPO_PUBLIC_API_URL=https://scanom-production.up.railway.app
   EXPO_PUBLIC_SUPABASE_URL=your_supabase_url
   EXPO_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key
   EXPO_PUBLIC_CONFIDENCE_THRESHOLD=0.70
   EXPO_PUBLIC_NEARBY_RADIUS_KM=5
   ```
2. Install packages and start Expo (use `--legacy-peer-deps` for Expo SDK 58):
   ```bash
   cd scanom-app
   npm install --legacy-peer-deps
   npx expo start -c
   ```
3. Scan the QR code with **Expo Go** on your iPhone (recommended over Xcode iOS Simulator on 8GB RAM to keep memory usage low). If school Wi-Fi blocks LAN connections, run:
   ```bash
   npx expo start --tunnel -c
   ```

### 3. Optional: Running the FastAPI Backend Locally on MacBook M2 (Apple Silicon)
> **Apple Silicon (M1/M2/M3) Note:** `scanom-backend/requirements.txt` lists `tensorflow-cpu` for Linux/Railway deployment. On Apple Silicon macOS (`arm64`), install `tensorflow` instead of `tensorflow-cpu`.

1. Create `scanom-backend/.env` (copy from `scanom-backend/.env.example`) with your `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, and `GEMINI_API_KEY`.
2. Create a Python 3.11 virtual environment and install dependencies:
   ```bash
   cd scanom-backend
   python3 -m venv .venv
   source .venv/bin/activate
   pip install fastapi "uvicorn[standard]" python-dotenv supabase httpx slowapi pillow numpy python-multipart scipy scikit-fuzzy networkx google-genai tensorflow
   ```
3. Start the server:
   ```bash
   uvicorn main:app --host 0.0.0.0 --port 8000 --reload
   ```
4. If testing local backend changes from a physical iPhone, find your MacBook's Wi-Fi IP (`ipconfig getifaddr en0`), set `EXPO_PUBLIC_API_URL=http://<mac-ip>:8000` in `scanom-app/.env`, and run `npx expo start -c`.

> **Note:** `start-backend.bat` is a Windows-only WSL2 helper script and is not used on macOS. `ml/train.py` is offline GPU training code (trained on an NVIDIA RTX 4060 Laptop GPU) and does not need to be re-run on the MacBook.
