"""MongoDB connection shared by the ingestion scripts."""

import os
import sys
from contextlib import contextmanager

from dotenv import load_dotenv
from pymongo import MongoClient
from pymongo.errors import PyMongoError


@contextmanager
def open_database():
    load_dotenv()
    uri, db_name = os.getenv("MONGO_URI"), os.getenv("MONGO_DB")
    if not uri or not db_name:
        sys.exit("Set MONGO_URI and MONGO_DB in .env (see .env.example).")

    try:
        with MongoClient(uri, serverSelectionTimeoutMS=5000) as client:
            yield client[db_name]
    except PyMongoError as error:
        sys.exit(f"MongoDB error: {error}")
