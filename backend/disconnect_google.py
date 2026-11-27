"""Ends every Google connection of the program, for the day the program's own survey page has taken over.

    python disconnect_google.py            shows what would be removed
    python disconnect_google.py --apply    removes it

What it does with --apply:
  1. Copies the responses still in the Google sheet into the program's store one last time (when Google still answers).
  2. Asks Google to withdraw the saved sign-ins, so they cannot be used again.
  3. Deletes the saved sign-ins, sheet links and OAuth client from the database.
Stored responses, projects and results are not touched.
Afterwards set AX_GOOGLE_SURVEY=false in .env, remove the AX_GOOGLE_* lines there, and restart the server.
Run it with the same DATABASE_URL the server uses.
"""
import sys
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

import app


def main():
    apply = "--apply" in sys.argv
    with Session(app.engine) as db:
        links = list(db.scalars(select(app.GoogleSurveyLink)))
        shared = db.get(app.SharedGoogleSurvey, 1)
        tokens = {link.refresh_token for link in links} | ({shared.refresh_token} if shared else set())
        tables = (app.GoogleSurveySelection, app.SharedSurveyAutomationOwner, app.GoogleSurveyLink, app.SharedGoogleSurvey, app.GoogleOAuthSettings)
        counts = {table.__tablename__: db.scalar(select(func.count()).select_from(table)) for table in tables}
        print("Google sign-ins saved:", len(tokens))
        print("Rows to remove:", counts)
        print("Responses in the program's store:", db.scalar(select(func.count()).select_from(app.SurveyResponse)))
        if not apply:
            print("Nothing was changed. Run again with --apply to disconnect.")
            return
        client_id, client_secret = app.google_oauth_config(db)
        source = db.get(app.GoogleSurveyLink, app.SURVEY_INTAKE_PROJECT) or (links[0] if links else None)
        if source and client_id and client_secret:
            try:
                added = app.import_google_responses(db, app.read_google_survey(source, client_id, client_secret))
                db.commit()
                print("Responses copied from the sheet one last time:", added)
            except Exception as error:
                print("The sheet could not be read for a last copy:", type(error).__name__)
        for token in tokens:
            try:
                urlopen(Request("https://oauth2.googleapis.com/revoke", data=urlencode({"token": token}).encode(),
                                headers={"Content-Type": "application/x-www-form-urlencoded"}), timeout=15)
                print("A sign-in was withdrawn at Google.")
            except Exception as error:
                print("Google did not confirm the withdrawal (it may have expired already):", type(error).__name__)
        for table in tables:
            db.execute(delete(table))
        config = db.get(app.SurveyAutomation, app.SURVEY_INTAKE_PROJECT)
        if config:
            config.source, config.baseline = "", "[]"
        db.commit()
        print("Google connections removed from the database.")
        print("Now set AX_GOOGLE_SURVEY=false in .env, remove the AX_GOOGLE_* lines, and restart the server.")


if __name__ == "__main__":
    main()
