# data-prep: updating the clinic list

PhilHealth republishes the YAKAP PDF every quarter. To refresh the site:

1. Download the new PDF into `data-prep/source/` (this folder is git-ignored).
   https://www.philhealth.gov.ph/partners/providers/facilities/accredited/YAKAP.pdf
2. Install the dependency once: `pip install -r data-prep/requirements.txt`
3. Keep a copy of the current data for the comparison:
   `copy public\data\clinics.json data-prep\source\old_clinics.json`  (macOS/Linux: `cp`)
4. From the project root, run:
   `python data-prep/convert_pdf.py data-prep/source/YAKAP.pdf -o public/data/clinics.json --prev data-prep/source/old_clinics.json`
5. Check the output:
   - It must say `sequence check: OK`. If not, rows were skipped or the layout changed.
   - Skim the added / removed / changed list for anything surprising.
   - Skim `extraction_report.txt` (written in the folder you ran from) for flagged rows.
6. Run `npm test`, then `npm run dev` and try a few searches.
7. Commit and push. Vercel redeploys automatically.
