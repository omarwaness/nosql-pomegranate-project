// One node per ID. Each constraint also creates an index for fast lookups.
CREATE CONSTRAINT plot_id IF NOT EXISTS FOR (n:Plot) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT crop_id IF NOT EXISTS FOR (n:Crop) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT variety_id IF NOT EXISTS FOR (n:Variety) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT disease_id IF NOT EXISTS FOR (n:Disease) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT symptom_id IF NOT EXISTS FOR (n:Symptom) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT condition_id IF NOT EXISTS FOR (n:Condition) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT treatment_id IF NOT EXISTS FOR (n:Treatment) REQUIRE n.id IS UNIQUE;
