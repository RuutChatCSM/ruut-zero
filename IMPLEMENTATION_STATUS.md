# Zero Mail → Ruut Email: Full Merge Plan
**Decision:** Full Merge (Option B)
**Date:** Feb 8, 2026
**Approach:** Merge Zero features INTO Ruut Email infrastructure

## 🎯 Objective

Merge Zero Mail's advanced email client features into existing Ruut Email:
- **Frontend:** Zero UI → `react-mail-frontend` 
- **Backend:** Zero processing → `ruut_email` API
- **Auth:** Unified Ruut Auth
- **Result:** Single, beautiful, unified product

## 📊 Current State

### Ruut Email (Target)
- Frontend: React 19 + Vite + Ant Design
- Backend: Node.js/Express + Mailcow
- Auth: Ruut Profile API (via `api_access_token`)

### Zero Mail (Source)
- Frontend: React Router, advanced email UI, AI features
- Backend: Cloudflare Workers, email sync, AI pipeline
- Auth: Better Auth (being replaced)

## 🏗️ Implementation Plan

### Phase 1: Auth (IN PROGRESS)
- [x] Ruut auth middleware created
- [ ] Update ruut_email routes
- [ ] Frontend auth client

### Phase 2: Frontend Merge
- Port Zero's email components to react-mail-frontend
- Adapt to Ant Design
- Unified navigation

### Phase 3: Backend Merge  
- Port email sync engine to ruut_email
- Add Gmail/Outlook OAuth
- AI pipeline integration

### Phase 4: Database
- Add Zero's email tables
- Link to Ruut account_id

### Phase 5: Testing & Deploy

## 📁 Post-Merge Structure

```
ruut_email/              # Enhanced backend
├── src/
│   ├── middleware/ruut-auth.ts ✅
│   ├── controllers/     # + email controllers
│   └── services/        # + sync engine
└── ...

react-mail-frontend/     # Enhanced frontend  
├── src/
│   ├── components/Mail/ # + Zero components
│   └── services/        # + auth client
└── ...

Zero/                    # Reference only
```

## 🚀 Status

**Phase 1:** Auth implementation in progress
**Timeline:** 1.5-2 weeks total
**Next:** Continue auth, start frontend port

---

See: `memory/zero-mail-merge-plan.md` for full details