"""One-time Google sign-in that prints the refresh token for the Worker.

Usage:
  pip3 install google-auth-oauthlib
  python3 get_token.py CLIENT_ID CLIENT_SECRET

Run this only AFTER the Google app is published (In production);
tokens issued while it is in Testing expire after 7 days.
"""
import sys

from google_auth_oauthlib.flow import InstalledAppFlow

if len(sys.argv) != 3:
    sys.exit("Usage: python3 get_token.py CLIENT_ID CLIENT_SECRET")

config = {
    "installed": {
        "client_id": sys.argv[1],
        "client_secret": sys.argv[2],
        "auth_uri": "https://accounts.google.com/o/oauth2/auth",
        "token_uri": "https://oauth2.googleapis.com/token",
        "redirect_uris": ["http://localhost"],
    }
}
flow = InstalledAppFlow.from_client_config(config, ["https://www.googleapis.com/auth/tasks"])
creds = flow.run_local_server(port=0, access_type="offline", prompt="consent")
if not creds.refresh_token:
    sys.exit("No refresh token came back. Remove the app at myaccount.google.com/permissions and run again.")
print("\nRefresh token (paste it when wrangler asks for GOOGLE_REFRESH_TOKEN):\n")
print(creds.refresh_token)
