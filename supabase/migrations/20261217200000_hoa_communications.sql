alter table bd_portal.archive drop constraint archive_category_check;
alter table bd_portal.archive add constraint archive_category_check
  check(category in ('service','files','contacts','directory','suppression','announcements','discussions'));
