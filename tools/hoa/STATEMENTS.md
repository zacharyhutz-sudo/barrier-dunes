# Monthly statements

Work on a private machine with PyMuPDF and Tesseract installed. Keep scans and generated files outside the repository.

1. Store the original in the board Library under **Financial packets**. Use YYYY-MM.pdf as the local filename. The portal blocks publication by source digest. For an existing restricted file, saving it privately under Monthly statements also protects the digest.
2. Run `python tools/hoa/statements.py PRIVATE_INPUT EMPTY_OUTPUT > private-manifest.jsonl`. Each output row lists source and draft hashes, page numbers and flagged pages. Keep this log private.
3. Compare the index, period and page counts against the original. The extractor recognizes the current Barrier Dunes revenues and expenses heading. Changed layouts and OCR errors can omit pages. A flagged page needs manual review. Verify every visible value and screen for private information. Rebuild any incorrect extract before upload. Rendered pages have no searchable text.
4. In Library, add only the review copies to **Statement extracts**. Each new file enters Official records → Board approvals. Record the source reference and reviewed pages in the decision note. Request changes if needed. Upload a corrected copy separately and leave the rejected copy private.
5. Approval records an internal decision only. Record any required board action separately. To release an approved copy, open Access settings, choose Monthly statements and Owner, complete review and confirm publication. Saving a restricted version requires fresh approval. Withdraw before reopening a published file.
