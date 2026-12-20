export const MCP_TOOL_SCOPES = {
  add_reaction: ['forum:write'],
  add_upvote: ['forum:write'],
  apply_tag: ['forum:write'],
  archive_tag: ['event:write', 'forum:write'],
  checkin_attendee: ['attendee:write'],
  create_category: ['forum:write'],
  create_event: ['event:write'],
  create_forum_comment: ['forum:write'],
  create_forum_post: ['forum:write'],
  create_newsletter: ['newsletter:write'],
  create_tag: ['event:write', 'forum:write'],
  delete_category: ['forum:write'],
  delete_forum_comment: ['forum:write'],
  delete_forum_post: ['forum:write'],
  delete_newsletter: ['newsletter:write'],
  delete_tag: ['event:write', 'forum:write'],
  discard_homepage_draft: ['admin:write'],
  fetch: ['chapter:read', 'event:read', 'forum:read'],
  filter_discussions_by_tag: ['forum:read'],
  flag_content: ['forum:write'],
  follow_discussion: ['forum:follow'],
  follow_tag: ['forum:follow'],
  get_analytics_dashboard: ['analytics:read'],
  get_categories: ['forum:read'],
  get_chapter_members: ['chapter:read'],
  get_chapter_team: ['chapter:read'],
  get_chapters: ['chapter:read'],
  get_discussion_follow_state: ['forum:read'],
  get_event_attendees: ['attendee:read'],
  get_event_recordings: ['recording:read'],
  get_event_transcripts: ['recording:read'],
  get_events: ['event:read'],
  get_feature_flag_targeting: ['admin:read'],
  get_feature_flags: ['admin:read'],
  get_flagged_content: ['forum:moderate', 'forum:read'],
  get_forum_comments: ['forum:read'],
  get_forum_discussions: ['forum:read'],
  get_forum_moderation_counts: ['forum:moderate', 'forum:read'],
  get_homepage: ['admin:read'],
  get_leaderboard: ['gamification:read'],
  get_my_chapters: ['user:read'],
  get_newsletter_audiences: ['newsletter:read'],
  get_newsletters: ['newsletter:read'],
  get_reactions: ['forum:read'],
  get_settings: ['admin:read'],
  get_style_settings: ['admin:read'],
  get_tags: ['forum:read'],
  list_analytics_dashboards: ['analytics:read'],
  list_settings: ['admin:read'],
  list_taxonomy_tags: ['event:read', 'forum:read'],
  lock_discussion: ['forum:moderate', 'forum:write'],
  mark_as_answer: ['forum:write'],
  merge_discussions: ['forum:moderate'],
  move_reply: ['forum:moderate'],
  pin_reply: ['forum:moderate'],
  publish_homepage: ['admin:write'],
  read_event_transcript: ['recording:read'],
  read_forum_discussion: ['forum:read'],
  read_newsletter: ['newsletter:read'],
  remove_reaction: ['forum:write'],
  remove_tag: ['forum:write'],
  remove_upvote: ['forum:write'],
  reset_feature_flag: ['admin:write'],
  resolve_flag: ['forum:moderate'],
  search: ['chapter:read', 'event:read'],
  search_events: ['event:read'],
  search_members: ['admin:read'],
  semantic_search: ['ai:read'],
  set_feature_flag: ['admin:write'],
  set_feature_flag_targeting: ['admin:write'],
  set_setting: ['admin:read', 'admin:write'],
  set_style_settings: ['admin:write'],
  unarchive_tag: ['event:write', 'forum:write'],
  unfollow_discussion: ['forum:follow'],
  unfollow_tag: ['forum:follow'],
  unlock_discussion: ['forum:moderate', 'forum:write'],
  unpin_reply: ['forum:moderate'],
  update_category: ['forum:write'],
  update_event: ['event:write'],
  update_forum_comment: ['forum:write'],
  update_forum_post: ['forum:write'],
  update_homepage_draft: ['admin:write'],
  update_newsletter: ['newsletter:write'],
  update_tag: ['event:write', 'forum:write'],
  upload_style_image: ['admin:write'],
};

export const DESTRUCTIVE_TOOL_PREFIX_RE = /^(delete_|discard_|reset_|publish_|merge_|archive_|unarchive_|resolve_|lock_|unlock_|set_feature_flag|set_style_settings|set_setting)/i;
export const WRITE_TOOL_PREFIX_RE = /^(create_|update_|checkin_|add_|remove_|apply_|flag_|follow_|unfollow_|mark_|move_|pin_|unpin_|upload_)/i;

export function classifyToolAccess(tool, grantedScopesList = []) {
  const scopes = MCP_TOOL_SCOPES[tool.name] || [];
  const desc = String(tool.description || '');
  const isStaffOnly = /bevy staff only/i.test(desc) || scopes.some((s) => s.startsWith('admin:'));
  const granted = new Set(Array.isArray(grantedScopesList) ? grantedScopesList : []);
  if (isStaffOnly) {
    return { status: 'staff-only', label: 'Staff-Only', badgeClass: 'badge badge-warn', scopes };
  }
  if (granted.size > 0 && scopes.length > 0) {
    const missing = scopes.filter((s) => !granted.has(s));
    if (missing.length > 0) {
      return { status: 'missing-scope', label: `Missing: ${missing.join(', ')}`, badgeClass: 'badge badge-err', scopes };
    }
    return { status: 'ready', label: 'Ready', badgeClass: 'badge badge-ok', scopes };
  }
  if (scopes.length > 0) {
    return { status: 'unknown', label: scopes.join(', '), badgeClass: 'badge badge-neutral', scopes };
  }
  return { status: 'ready', label: 'Available', badgeClass: 'badge badge-ok', scopes: [] };
}
