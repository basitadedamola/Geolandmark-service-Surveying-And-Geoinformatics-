-- GeoLandmark schema: users, land parcels (PostGIS polygons), owners, ownership
-- history and buildings. Every geometry is stored in WGS 84 (EPSG:4326).

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE user_role AS ENUM ('admin', 'surveyor');
CREATE TYPE user_status AS ENUM ('pending', 'active', 'suspended');

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name     text NOT NULL,
  email         text NOT NULL,
  password_hash text NOT NULL,
  role          user_role NOT NULL DEFAULT 'surveyor',
  status        user_status NOT NULL DEFAULT 'pending',
  -- Surveyors Council of Nigeria registration number.
  surcon_number text,
  phone         text,
  last_login_at timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX users_email_key ON users (lower(email));

CREATE TYPE land_use AS ENUM (
  'residential', 'commercial', 'industrial', 'institutional',
  'agricultural', 'recreational', 'mixed_use'
);
CREATE TYPE parcel_status AS ENUM ('pending', 'verified', 'disputed');

CREATE TABLE parcels (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Survey plan number, e.g. OS/IFC/2023/014. This is what buyers verify against.
  plan_number       text NOT NULL,
  title             text NOT NULL,
  land_use          land_use NOT NULL,
  zoning            text,
  address           text NOT NULL,
  lga               text NOT NULL DEFAULT 'Ife Central',
  state             text NOT NULL DEFAULT 'Osun',
  legal_description text,
  survey_date       date,
  boundary          geometry(Polygon, 4326) NOT NULL,
  -- Point inside the polygon used for markers and search results.
  location          geometry(Point, 4326) NOT NULL,
  area_sqm          double precision NOT NULL,
  status            parcel_status NOT NULL DEFAULT 'pending',
  status_note       text,
  surveyed_by       uuid REFERENCES users (id) ON DELETE SET NULL,
  verified_by       uuid REFERENCES users (id) ON DELETE SET NULL,
  verified_at       timestamptz,
  is_sample         boolean NOT NULL DEFAULT false,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT parcels_boundary_valid CHECK (ST_IsValid(boundary)),
  CONSTRAINT parcels_area_positive CHECK (area_sqm > 0)
);

CREATE UNIQUE INDEX parcels_plan_number_key ON parcels (upper(plan_number));
CREATE INDEX parcels_boundary_idx ON parcels USING gist (boundary);
CREATE INDEX parcels_location_idx ON parcels USING gist (location);
CREATE INDEX parcels_status_idx ON parcels (status);
CREATE INDEX parcels_land_use_idx ON parcels (land_use);

CREATE TYPE owner_type AS ENUM ('individual', 'corporate', 'family', 'government');
CREATE TYPE title_type AS ENUM (
  'certificate_of_occupancy', 'governors_consent', 'deed_of_assignment',
  'registered_conveyance', 'customary'
);

CREATE TABLE owners (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name  text NOT NULL,
  owner_type owner_type NOT NULL DEFAULT 'individual',
  phone      text,
  email      text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- One row per change of ownership. The current owner has is_current = true.
CREATE TABLE ownerships (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parcel_id    uuid NOT NULL REFERENCES parcels (id) ON DELETE CASCADE,
  owner_id     uuid NOT NULL REFERENCES owners (id) ON DELETE RESTRICT,
  title_type   title_type NOT NULL,
  title_number text,
  acquired_on  date,
  is_current   boolean NOT NULL DEFAULT true,
  recorded_by  uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ownerships_parcel_idx ON ownerships (parcel_id);
CREATE UNIQUE INDEX ownerships_one_current_per_parcel ON ownerships (parcel_id) WHERE is_current;

CREATE TYPE building_use AS ENUM (
  'residential', 'commercial', 'industrial', 'institutional', 'religious', 'mixed_use', 'other'
);

CREATE TABLE buildings (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parcel_id    uuid NOT NULL REFERENCES parcels (id) ON DELETE CASCADE,
  name         text NOT NULL,
  building_use building_use NOT NULL,
  storeys      integer NOT NULL DEFAULT 1 CHECK (storeys BETWEEN 1 AND 100),
  year_built   integer CHECK (year_built BETWEEN 1800 AND 2100),
  location     geometry(Point, 4326) NOT NULL,
  recorded_by  uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX buildings_parcel_idx ON buildings (parcel_id);
CREATE INDEX buildings_location_idx ON buildings USING gist (location);
