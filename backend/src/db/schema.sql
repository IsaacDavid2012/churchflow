-- Enable UUID extension if needed
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Church Profile Settings (Jesus My Rock Church)
CREATE TABLE IF NOT EXISTS church_profile (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL DEFAULT 'Jesus My Rock Church',
    tagline VARCHAR(255) DEFAULT 'Standing Firm on Christ the Solid Rock',
    lead_pastor VARCHAR(255) DEFAULT 'Pastor Joseph',
    email VARCHAR(255) DEFAULT 'jesusmyrockchurch@gmail.com',
    phone VARCHAR(50) DEFAULT '+60 3-7722 1484',
    address TEXT DEFAULT '18-3, Jalan PJU 8/5G, Damansara Perdana, 47820 Petaling Jaya, Selangor, Malaysia',
    website VARCHAR(255) DEFAULT 'https://www.instagram.com/jesusmyrockchurch/',
    primary_color VARCHAR(50) DEFAULT '#c59c6c',
    youtube_channel_id VARCHAR(100) DEFAULT 'UCkgenI4IULye4vDjrGRo-aA',
    youtube_channel_handle VARCHAR(100) DEFAULT '@jesusmyrockchurchkl',
    youtube_auto_post_live BOOLEAN DEFAULT true,
    youtube_api_key VARCHAR(255),
    youtube_is_live BOOLEAN DEFAULT false,
    youtube_current_live_video_id VARCHAR(100),
    youtube_current_live_title VARCHAR(255),
    youtube_last_checked_at TIMESTAMPTZ,
    propresenter_host VARCHAR(255) DEFAULT '192.168.1.50',
    propresenter_port INT DEFAULT 1025,
    propresenter_bridge_port INT DEFAULT 5055,
    propresenter_mode VARCHAR(50) DEFAULT 'auto',
    propresenter_target_os VARCHAR(50) DEFAULT 'mac',
    propresenter_token VARCHAR(255),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Campuses / Locations
CREATE TABLE IF NOT EXISTS campuses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    address TEXT,
    is_main BOOLEAN DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Ministries / Teams (e.g. Worship, Production & Tech, Ushers & Greeters, Kids Rock, Prayer, Hospitality)
CREATE TABLE IF NOT EXISTS ministries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL UNIQUE,
    description TEXT,
    icon VARCHAR(50) DEFAULT 'Users',
    color VARCHAR(50) DEFAULT 'indigo',
    sort_order INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ministries_sort ON ministries(sort_order);

-- Users table (RBAC: Admin / Pastor / Leader / Volunteer)
CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(255) UNIQUE,
    username VARCHAR(100) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(50) NOT NULL DEFAULT 'volunteer', -- 'admin', 'pastor', 'leader', 'volunteer'
    name VARCHAR(100) NOT NULL,
    status VARCHAR(50) NOT NULL DEFAULT 'active', -- 'active', 'invited', 'disabled'
    force_password_reset BOOLEAN DEFAULT false,
    token_version INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

-- Refresh tokens for secure JWT rotation
CREATE TABLE IF NOT EXISTS refresh_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash VARCHAR(255) NOT NULL,
    family_id UUID,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked BOOLEAN DEFAULT false,
    revoked_at TIMESTAMPTZ,
    replaced_by UUID,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_hash ON refresh_tokens(token_hash);

-- Households / Families (Planning Center People)
CREATE TABLE IF NOT EXISTS households (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    primary_phone VARCHAR(50),
    address TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- People / Musicians table (Planning Center People Directory & Volunteer Roster)
CREATE TABLE IF NOT EXISTS musicians (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    name VARCHAR(255) NOT NULL,
    email VARCHAR(255),
    phone VARCHAR(50),
    roles TEXT[] NOT NULL DEFAULT '{}',
    ministry VARCHAR(100) DEFAULT 'Worship Team',
    status VARCHAR(50) NOT NULL DEFAULT 'member', -- 'member', 'regular', 'visitor', 'leader', 'staff'
    role VARCHAR(50) NOT NULL DEFAULT 'member', -- 'admin', 'pastor', 'manager', 'member'
    household_id UUID REFERENCES households(id) ON DELETE SET NULL,
    household_role VARCHAR(50) DEFAULT 'individual', -- 'head', 'spouse', 'child', 'individual'
    birthday DATE,
    gender VARCHAR(20),
    address TEXT,
    notes TEXT,
    active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_musicians_active ON musicians(active);
CREATE INDEX IF NOT EXISTS idx_musicians_status ON musicians(status);
CREATE INDEX IF NOT EXISTS idx_musicians_ministry ON musicians(ministry);
CREATE INDEX IF NOT EXISTS idx_musicians_household ON musicians(household_id);

-- Small Groups / Life Groups (Planning Center Groups)
CREATE TABLE IF NOT EXISTS groups (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    category VARCHAR(100) DEFAULT 'Life Group',
    leader_name VARCHAR(255),
    leader_id UUID REFERENCES musicians(id) ON DELETE SET NULL,
    meeting_day VARCHAR(50) DEFAULT 'Wednesday',
    meeting_time VARCHAR(50) DEFAULT '7:00 PM',
    location VARCHAR(255) DEFAULT 'Fellowship Hall Room 201',
    description TEXT,
    member_count INT DEFAULT 0,
    leader_phone VARCHAR(50),
    active BOOLEAN DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_groups_category ON groups(category);

-- Positions Template (Ministry role templates)
CREATE TABLE IF NOT EXISTS positions_template (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL UNIQUE,
    ministry VARCHAR(100) DEFAULT 'Worship Team',
    ministry_id UUID REFERENCES groups(id) ON DELETE SET NULL,
    sort_order INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_positions_sort ON positions_template(sort_order);
CREATE INDEX IF NOT EXISTS idx_positions_ministry ON positions_template(ministry);
CREATE INDEX IF NOT EXISTS idx_positions_ministry_id ON positions_template(ministry_id);

-- Songs Library (Planning Center Services Songs)
CREATE TABLE IF NOT EXISTS songs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title VARCHAR(255) NOT NULL,
    artist VARCHAR(255),
    default_key VARCHAR(10) DEFAULT 'C',
    bpm INT DEFAULT 72,
    time_signature VARCHAR(10) DEFAULT '4/4',
    ccli_number VARCHAR(50),
    lyrics_preview TEXT,
    chart_url TEXT,
    youtube_url TEXT,
    spotify_url TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_songs_title ON songs(title);
CREATE INDEX IF NOT EXISTS idx_songs_artist ON songs(artist);
CREATE INDEX IF NOT EXISTS idx_songs_key ON songs(default_key);

-- Service Types table
CREATE TABLE IF NOT EXISTS service_types (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL UNIQUE,
    description TEXT,
    default_time VARCHAR(50) DEFAULT '10:00 AM',
    sort_order INT DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_service_types_name ON service_types(name);

INSERT INTO service_types (name, description, default_time, sort_order)
VALUES 
  ('Sunday Morning Celebration', 'Main Sunday worship service and preaching', '10:00 AM', 1),
  ('Sunday Evening Praise & Word', 'Evening praise and prophetic word gathering', '6:00 PM', 2),
  ('Midweek Encounter & Prayer', 'Wednesday prayer, intercession and Bible study', '8:00 PM', 3),
  ('Youth Revolution (Friday)', 'Youth and young adult worship service', '8:00 PM', 4),
  ('Night of Worship & Prophetic', 'Extended worship, soaking and prophetic encounter', '8:30 PM', 5),
  ('Special Gathering', 'Conferences, holiday celebrations, and special services', '10:00 AM', 6)
ON CONFLICT (name) DO NOTHING;

-- Services table
CREATE TABLE IF NOT EXISTS services (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    service_date DATE NOT NULL,
    service_time VARCHAR(50) DEFAULT '10:00 AM',
    service_type VARCHAR(100) DEFAULT 'Sunday Morning Celebration',
    campus_id UUID REFERENCES campuses(id) ON DELETE SET NULL,
    theme VARCHAR(255),
    token VARCHAR(64) NOT NULL UNIQUE,
    worship_leader_id UUID REFERENCES musicians(id) ON DELETE SET NULL,
    notes TEXT,
    status VARCHAR(50) NOT NULL DEFAULT 'draft', -- 'draft', 'availability_open', 'rostered', 'confirmed', 'completed'
    deadline_hours_before INT NOT NULL DEFAULT 48,
    position_ids UUID[] DEFAULT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_services_date ON services(service_date);
CREATE INDEX IF NOT EXISTS idx_services_token ON services(token);
CREATE INDEX IF NOT EXISTS idx_services_status ON services(status);

-- Service Plan / Order of Service (Run Sheet items)
CREATE TABLE IF NOT EXISTS service_plan_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    item_order INT NOT NULL DEFAULT 0,
    item_type VARCHAR(50) NOT NULL DEFAULT 'item', -- 'header', 'song', 'item', 'media', 'sermon', 'prayer', 'offering', 'announcement'
    title VARCHAR(255) NOT NULL,
    duration_minutes INT DEFAULT 5,
    leader VARCHAR(255),
    song_id UUID REFERENCES songs(id) ON DELETE SET NULL,
    song_key VARCHAR(10),
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_plan_items_service ON service_plan_items(service_id);
CREATE INDEX IF NOT EXISTS idx_plan_items_order ON service_plan_items(service_id, item_order);

-- Availability table (musician/volunteer responses per service)
CREATE TABLE IF NOT EXISTS availability (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    musician_id UUID NOT NULL REFERENCES musicians(id) ON DELETE CASCADE,
    service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    status VARCHAR(20) NOT NULL, -- 'available', 'declined', 'no_response'
    responded_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT uq_musician_service UNIQUE (musician_id, service_id)
);

CREATE INDEX IF NOT EXISTS idx_availability_service ON availability(service_id);
CREATE INDEX IF NOT EXISTS idx_availability_musician ON availability(musician_id);

-- Assignments table (Lineup per service: primary/backup per position)
CREATE TABLE IF NOT EXISTS assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    position_id UUID NOT NULL REFERENCES positions_template(id) ON DELETE CASCADE,
    musician_id UUID REFERENCES musicians(id) ON DELETE SET NULL,
    role_slot VARCHAR(20) NOT NULL, -- 'primary', 'backup'
    status VARCHAR(20) NOT NULL DEFAULT 'pending', -- 'pending', 'confirmed', 'declined', 'promoted'
    assigned_at TIMESTAMPTZ DEFAULT NOW(),
    notes TEXT,
    CONSTRAINT uq_service_position_slot UNIQUE (service_id, position_id, role_slot)
);

CREATE INDEX IF NOT EXISTS idx_assignments_service ON assignments(service_id);
CREATE INDEX IF NOT EXISTS idx_assignments_musician ON assignments(musician_id);
CREATE INDEX IF NOT EXISTS idx_assignments_status ON assignments(status);

-- Notifications log (Audit trail for auto-shuffles, backup promotions, decline-reshuffles, admin actions)
CREATE TABLE IF NOT EXISTS notifications_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    service_id UUID REFERENCES services(id) ON DELETE SET NULL,
    type VARCHAR(50) NOT NULL,
    message TEXT NOT NULL,
    metadata JSONB DEFAULT '{}'::jsonb,
    undone_at TIMESTAMPTZ,
    undone_by VARCHAR(255),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_service ON notifications_log(service_id);
CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications_log(created_at DESC);

-- Device Tokens for FCM Push Notifications
CREATE TABLE IF NOT EXISTS device_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    musician_id UUID REFERENCES musicians(id) ON DELETE CASCADE,
    token VARCHAR(500) NOT NULL UNIQUE,
    platform VARCHAR(50) DEFAULT 'android', -- 'android', 'ios', 'web'
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_device_tokens_musician ON device_tokens(musician_id);

-- Ministry Members (Classroom volunteer assignments & managers)
CREATE TABLE IF NOT EXISTS ministry_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ministry_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    musician_id UUID NOT NULL REFERENCES musicians(id) ON DELETE CASCADE,
    role VARCHAR(50) NOT NULL DEFAULT 'member', -- 'manager', 'member'
    assigned_by UUID REFERENCES users(id) ON DELETE SET NULL,
    joined_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT uq_ministry_musician UNIQUE (ministry_id, musician_id)
);

CREATE INDEX IF NOT EXISTS idx_ministry_members_ministry ON ministry_members(ministry_id);
CREATE INDEX IF NOT EXISTS idx_ministry_members_musician ON ministry_members(musician_id);

-- Ministry Announcements (Google Classroom style feed)
CREATE TABLE IF NOT EXISTS ministry_announcements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ministry_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    author_id UUID REFERENCES users(id) ON DELETE SET NULL,
    author_name VARCHAR(255) NOT NULL,
    author_role VARCHAR(50) NOT NULL DEFAULT 'manager',
    title VARCHAR(255) NOT NULL,
    content TEXT NOT NULL,
    media_url TEXT,
    media_type VARCHAR(50),
    media_name VARCHAR(255),
    media_size INTEGER,
    is_pinned BOOLEAN DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ministry_announcements_ministry ON ministry_announcements(ministry_id);
CREATE INDEX IF NOT EXISTS idx_ministry_announcements_created ON ministry_announcements(created_at DESC);

-- Ministry Chat Messages (Team Chat Space)
CREATE TABLE IF NOT EXISTS ministry_chat_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ministry_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    sender VARCHAR(50) NOT NULL DEFAULT 'member',
    sender_role VARCHAR(50) NOT NULL DEFAULT 'member',
    sender_name VARCHAR(255) NOT NULL,
    message TEXT DEFAULT '',
    media_url TEXT,
    media_type VARCHAR(50),
    media_name VARCHAR(255),
    media_size INTEGER,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ministry_chat_ministry ON ministry_chat_messages(ministry_id);
CREATE INDEX IF NOT EXISTS idx_ministry_chat_created ON ministry_chat_messages(created_at ASC);

-- General Church Announcements (WhatsApp Community General Broadcast - Pastors & Admins only)
CREATE TABLE IF NOT EXISTS general_announcements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    author_id UUID REFERENCES users(id) ON DELETE SET NULL,
    author_name VARCHAR(255) NOT NULL,
    author_role VARCHAR(50) NOT NULL DEFAULT 'pastor',
    title VARCHAR(255) NOT NULL,
    content TEXT NOT NULL,
    media_url TEXT,
    media_type VARCHAR(50),
    media_name VARCHAR(255),
    media_size INTEGER,
    is_pinned BOOLEAN DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_general_announcements_created ON general_announcements(created_at DESC);

-- General Church Chat Messages (WhatsApp Community General Chat - Whole Church Family)
CREATE TABLE IF NOT EXISTS general_chat_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    sender_name VARCHAR(255) NOT NULL,
    sender_role VARCHAR(50) NOT NULL DEFAULT 'member',
    message TEXT DEFAULT '',
    media_url TEXT,
    media_type VARCHAR(50),
    media_name VARCHAR(255),
    media_size INTEGER,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_general_chat_created ON general_chat_messages(created_at ASC);

-- Feed Posts (Church Social Media Timeline & Announcements - Pastors, Admins & Managers can post)
CREATE TABLE IF NOT EXISTS feed_posts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    author_id UUID REFERENCES users(id) ON DELETE SET NULL,
    author_name VARCHAR(255) NOT NULL,
    author_role VARCHAR(50) NOT NULL DEFAULT 'admin',
    post_type VARCHAR(50) NOT NULL DEFAULT 'announcement', -- 'announcement', 'event', 'media', 'devotional'
    title VARCHAR(255) NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    event_date TIMESTAMPTZ,
    event_location VARCHAR(255),
    destination VARCHAR(50) NOT NULL DEFAULT 'home', -- 'home', 'ministry', 'both'
    ministry_id UUID REFERENCES groups(id) ON DELETE CASCADE,
    media_url TEXT,
    media_type VARCHAR(50), -- 'image', 'video', 'sbp', 'pdf'
    media_name VARCHAR(255),
    media_size INTEGER,
    media_attachments JSONB DEFAULT '[]'::jsonb, -- Array of up to 10 photos/videos: [{ url, type, name, size }]
    is_pinned BOOLEAN DEFAULT false,
    likes_count INTEGER DEFAULT 0,
    comments_count INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_feed_posts_destination ON feed_posts(destination);
CREATE INDEX IF NOT EXISTS idx_feed_posts_ministry ON feed_posts(ministry_id);
CREATE INDEX IF NOT EXISTS idx_feed_posts_created ON feed_posts(is_pinned DESC, created_at DESC);

-- Feed Post Likes (Interactive User Reactions - All registered members can like)
CREATE TABLE IF NOT EXISTS feed_post_likes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    post_id UUID NOT NULL REFERENCES feed_posts(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_name VARCHAR(255) NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT uq_feed_post_like UNIQUE (post_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_feed_post_likes_post ON feed_post_likes(post_id);
CREATE INDEX IF NOT EXISTS idx_feed_post_likes_user ON feed_post_likes(user_id);

-- Feed Post Comments (Interactive Conversation Threads - All registered members can comment)
CREATE TABLE IF NOT EXISTS feed_post_comments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    post_id UUID NOT NULL REFERENCES feed_posts(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_name VARCHAR(255) NOT NULL,
    user_role VARCHAR(50) NOT NULL DEFAULT 'member',
    content TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_feed_post_comments_post ON feed_post_comments(post_id, created_at ASC);

-- WhatsApp Two-Way Messages & RSVP Tracking (Isaac Admin Hub)
CREATE TABLE IF NOT EXISTS whatsapp_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    wa_message_id VARCHAR(255) UNIQUE,
    chat_jid VARCHAR(100) NOT NULL,
    phone VARCHAR(50),
    contact_name VARCHAR(255),
    musician_id UUID REFERENCES musicians(id) ON DELETE SET NULL,
    service_id UUID REFERENCES services(id) ON DELETE SET NULL,
    position_id UUID REFERENCES positions_template(id) ON DELETE SET NULL,
    direction VARCHAR(20) NOT NULL, -- 'inbound' | 'outbound'
    message_type VARCHAR(50) NOT NULL DEFAULT 'chat', -- 'chat' | 'rsvp_invite' | 'rsvp_reminder' | 'rsvp_promotion' | 'rsvp_reply' | 'schedule_update' | 'broadcast'
    intent VARCHAR(60),
    body TEXT NOT NULL,
    status VARCHAR(30) DEFAULT 'sent', -- 'sent' | 'delivered' | 'read' | 'received' | 'failed'
    metadata JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wa_messages_chat_jid ON whatsapp_messages(chat_jid, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_wa_messages_musician ON whatsapp_messages(musician_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wa_messages_service ON whatsapp_messages(service_id);

-- WhatsApp Command Center Leader Sessions (Stateful Dummy-Proof Wizard for Admins/Pastors/Leaders)
CREATE TABLE IF NOT EXISTS whatsapp_leader_sessions (
    musician_id UUID PRIMARY KEY REFERENCES musicians(id) ON DELETE CASCADE,
    phone VARCHAR(50),
    step VARCHAR(60) NOT NULL DEFAULT 'idle',
    state JSONB DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Pending Admin Approvals (Governance gate for all non-YouTube automatic actions)
CREATE TABLE IF NOT EXISTS pending_admin_approvals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    action_type VARCHAR(60) NOT NULL, -- 'deadline_auto_promote' | 'whatsapp_24h_reminder' | 'decline_auto_promote' | 'auto_shuffle'
    title VARCHAR(255) NOT NULL,
    summary TEXT NOT NULL,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    dedupe_key VARCHAR(255),
    status VARCHAR(30) NOT NULL DEFAULT 'pending', -- 'pending' | 'approved' | 'rejected'
    requested_by VARCHAR(100) DEFAULT 'system_cron',
    reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
    reviewed_by_name VARCHAR(255),
    decision_note TEXT,
    reviewed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_approvals_status_created ON pending_admin_approvals(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_approvals_dedupe ON pending_admin_approvals(dedupe_key, status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_approvals_pending_dedupe ON pending_admin_approvals(dedupe_key) WHERE status = 'pending' AND dedupe_key IS NOT NULL;

-- 1. Volunteer Blackout Dates & Recurring Unavailability
CREATE TABLE IF NOT EXISTS musician_blackouts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    musician_id UUID NOT NULL REFERENCES musicians(id) ON DELETE CASCADE,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL CHECK (end_date >= start_date),
    recurrence_rule VARCHAR(50) DEFAULT 'none', -- 'none' | 'first_sunday' | 'last_sunday' | 'every_sunday'
    reason TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_blackouts_musician ON musician_blackouts(musician_id, start_date, end_date);

-- 2. Peer Swap / Sub-Request Workflow (Admin-Approved)
CREATE TABLE IF NOT EXISTS swap_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    position_id UUID NOT NULL REFERENCES positions_template(id) ON DELETE CASCADE,
    requester_musician_id UUID NOT NULL REFERENCES musicians(id) ON DELETE CASCADE,
    target_musician_id UUID NOT NULL REFERENCES musicians(id) ON DELETE CASCADE,
    status VARCHAR(30) NOT NULL DEFAULT 'pending_peer', -- 'pending_peer' | 'pending_admin' | 'approved' | 'rejected'
    reason TEXT,
    approval_id UUID REFERENCES pending_admin_approvals(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_swaps_service ON swap_requests(service_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_swaps_active_slot ON swap_requests(service_id, position_id) WHERE status IN ('pending_peer', 'pending_admin');

-- 3. Rehearsal & Soundcheck Scheduling + Check-In
CREATE TABLE IF NOT EXISTS service_rehearsals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    rehearsal_date DATE NOT NULL,
    call_time VARCHAR(50) NOT NULL,
    location VARCHAR(255) DEFAULT 'Main Sanctuary',
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (service_id)
);

CREATE TABLE IF NOT EXISTS rehearsal_attendance (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    rehearsal_id UUID NOT NULL REFERENCES service_rehearsals(id) ON DELETE CASCADE,
    musician_id UUID NOT NULL REFERENCES musicians(id) ON DELETE CASCADE,
    status VARCHAR(30) NOT NULL DEFAULT 'pending', -- 'pending' | 'attending' | 'absent' | 'checked_in'
    checked_in_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (rehearsal_id, musician_id)
);

-- 4. Practice Mode (Audio Stems / Click / Reference Tracks + BPM & Capo)
CREATE TABLE IF NOT EXISTS song_practice_tracks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    song_id VARCHAR(255) NOT NULL,
    title VARCHAR(255) NOT NULL,
    track_type VARCHAR(30) NOT NULL DEFAULT 'reference', -- 'reference' | 'click' | 'stem'
    audio_url TEXT NOT NULL,
    bpm INTEGER CHECK (bpm IS NULL OR (bpm >= 20 AND bpm <= 400)),
    capo INTEGER DEFAULT 0 CHECK (capo >= 0 AND capo <= 12),
    created_by VARCHAR(255),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_practice_tracks_song ON song_practice_tracks(song_id);

-- 5. Service-Type Templates (1-Click Service Creation)
CREATE TABLE IF NOT EXISTS service_type_templates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    service_type_name VARCHAR(150) NOT NULL UNIQUE,
    position_ids UUID[],
    default_time VARCHAR(50) DEFAULT '10:00 AM',
    default_runsheet JSONB DEFAULT '[]'::jsonb,
    notes TEXT,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 6. Verified WhatsApp Identities (replaces hardcoded LID maps)
CREATE TABLE IF NOT EXISTS wa_identities (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    musician_id UUID REFERENCES musicians(id) ON DELETE CASCADE,
    phone_e164 VARCHAR(50) UNIQUE,
    wa_lid VARCHAR(100) UNIQUE,
    is_whatsapp_hub_admin BOOLEAN DEFAULT false,
    verified BOOLEAN DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT NOW()
);




