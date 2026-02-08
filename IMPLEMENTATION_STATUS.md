# Zero Mail → Ruut Auth Migration - Implementation Status
**Started:** Feb 8, 2026
**Branch:** `zero-mail-auth-migration`

## ✅ Phase 1: Analysis Complete

### Ruut Auth System Identified

**Auth Pattern:**
- Header: `api_access_token`
- Validation: External API call to `RUUT_PROFILE_API`
- Response: `{ account_id, email, name, permissions }`
- Caching: Redis (1 hour TTL)

**Files Analyzed:**
- `/ruut_email/src/middleware/authentication.ts` - Token validation logic
- `/ruut_email/src/config/config.ts` - Environment configuration
- `/react-mail-frontend/src/services/auth.js` - Frontend auth
- `/Zero/apps/server/src/lib/auth.ts` - Current Better Auth config

## 🏗️ Phase 2: Implementation In Progress

### Files Created
1. ✅ `/apps/server/src/lib/ruut-auth.ts` - Ruut auth middleware

### Implementation Plan

#### Backend Changes (apps/server)

1. **Environment Variables**
   - Add `RUUT_PROFILE_API` to env.ts
   - Add `RUUT_AUTH_ENABLED` flag for gradual migration

2. **Auth Middleware Replacement**
   - Replace Better Auth middleware with Ruut auth
   - Update all protected routes
   - Maintain backward compatibility during transition

3. **Route Updates**
   - `/api/auth/*` - Replace with Ruut auth endpoints
   - Keep OAuth connection handlers for Gmail integration
   - Update user context extraction

4. **Database Schema**
   - Add `ruut_account_id` field to users table
   - Migration script for existing users

#### Frontend Changes (apps/mail)

1. **Auth Client Update**
   - Replace Better Auth client with Ruut auth
   - Update login/signup forms
   - Handle token storage (localStorage)

2. **API Integration**
   - Update API client to send `api_access_token` header
   - Handle auth errors and redirects

3. **Protected Routes**
   - Update route guards
   - Handle unauthenticated states

## 📋 Implementation Checklist

### Backend
- [x] Create Ruut auth middleware
- [ ] Update env.ts with RUUT_PROFILE_API
- [ ] Create auth route handlers
- [ ] Update protected routes
- [ ] Add user migration logic
- [ ] Test auth flow

### Frontend
- [ ] Create Ruut auth client
- [ ] Update login page
- [ ] Update API client
- [ ] Update protected routes
- [ ] Test end-to-end

### Database
- [ ] Add ruut_account_id column
- [ ] Create migration script
- [ ] Test data migration

### Testing
- [ ] Unit tests for auth middleware
- [ ] Integration tests for auth flow
- [ ] End-to-end testing
- [ ] Performance testing

## 🔄 Current Status

**Active Task:** Creating Ruut auth middleware and route handlers

**Next Steps:**
1. Update environment configuration
2. Replace auth routes
3. Update frontend auth client
4. Test integration

**Blockers:** None

## 📁 Key Files

**New Files:**
- `apps/server/src/lib/ruut-auth.ts` - Auth middleware ✅

**Modified Files:**
- (In progress) `apps/server/src/routes/auth.ts`
- (Pending) `apps/server/src/env.ts`
- (Pending) `apps/mail/lib/auth-client.ts`

## 📝 Notes

- **Backward Compatibility:** Plan to maintain during transition
- **OAuth:** Gmail/Microsoft OAuth will be preserved for email connections
- **Session:** Moving from Better Auth sessions to Ruut token validation
- **Cache:** Redis caching implemented for performance

---

*Implementation in progress. Will open PR when complete.*
