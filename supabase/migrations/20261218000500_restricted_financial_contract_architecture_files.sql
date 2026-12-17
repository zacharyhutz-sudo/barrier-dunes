alter table bd_portal.file_pilot drop constraint file_pilot_source_format,
  add constraint file_pilot_source_format check (
    (request_no is null and (
      source_folder ~ '^Board Meeting Minutes/20[0-9]{2}$'
      or split_part(source_folder,'/',1) in ('Governing Docs: Declaration, Bylaws and Rules','HOA Guidelines & Homeowner Resources','Financial Statements','Architectural Control Committee','HOA Provider Contracts')
    ) and ext in ('doc','docx','pdf','jpg','png','rtf','xlsx','xls','ppt','pptx','txt','zip','bin','gif','heic','csv','msg','mov','mp4','odt','pages','numbers','bmp','wav','mp3','jpeg'))
    or (request_no is not null and source_folder='Service Requests' and ext='jpg')
  );
