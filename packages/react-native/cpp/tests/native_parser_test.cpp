#include "../NativeParser.hpp"
#include "../Pnr2Engine.hpp"

#include <cstdint>
#include <fstream>
#include <iostream>
#include <string>
#include <vector>

using margelo::nitro::datacomvn_tinyaeroner::Pnr2Engine;
namespace NativeParser = margelo::nitro::datacomvn_tinyaeroner::NativeParser;

namespace {

bool readFileBytes(const std::string& path, std::vector<uint8_t>& out) {
  std::ifstream ifs(path, std::ios::binary | std::ios::ate);
  if (!ifs) return false;
  const std::streamsize sz = ifs.tellg();
  if (sz < 0) return false;
  out.resize(static_cast<size_t>(sz));
  ifs.seekg(0, std::ios::beg);
  return sz == 0 || static_cast<bool>(ifs.read(reinterpret_cast<char*>(out.data()), sz));
}

#define CHECK(cond, msg)                                                  \
  do {                                                                    \
    if (!(cond)) {                                                        \
      std::cerr << "[FAIL] " << (msg) << " (line " << __LINE__ << ")\n"; \
      return 1;                                                           \
    }                                                                     \
  } while (0)

} // namespace

int main(int argc, char** argv) {
  const std::string modelPath =
      argc > 1 ? argv[1] : "../../../../models/hiersepcnn-v2/model.pnr2";
  std::vector<uint8_t> weights;
  if (!readFileBytes(modelPath, weights)) {
    std::cerr << "[FAIL] Could not read model at " << modelPath << "\n";
    return 1;
  }

  Pnr2Engine engine;
  CHECK(engine.loadModel(weights.data(), weights.size()), "loadModel failed");

  // 1. Tra Vinh CCCD missing leading zero (`084305123456` -> `84305123456`)
  {
    const std::string json = NativeParser::parseToJson(
        engine, "NGUYEN THI MAI 15/03/2005 CCCD 84305123456", "2026-08-20", "2026-01-10");
    CHECK(json.find("CCCD_LEADING_ZERO_LOST") != std::string::npos,
          "Expected CCCD_LEADING_ZERO_LOST for 84305123456: " + json);
    CHECK(json.find("\"084305123456\"") != std::string::npos,
          "Expected padded alternative 084305123456: " + json);
    CHECK(json.find("PHONE_REJECTED_AS_DOC") == std::string::npos,
          "Must not reject 84305123456 as VN phone: " + json);
  }

  // 2. Real VN mobile phone `84912345678` must NOT become a document
  {
    const std::string json = NativeParser::parseToJson(
        engine, "NGUYEN VAN AN 15/03/1995 SDT 84912345678", "2026-08-20", "2026-01-10");
    CHECK(json.find("\"documentCode\":{\"status\":\"accepted\"") == std::string::npos,
          "Real phone 84912345678 must not be accepted as documentCode: " + json);
    CHECK(json.find("\"value\":\"84912345678\"") == std::string::npos,
          "Real phone 84912345678 must not appear as any field value: " + json);
  }

  // 3. Real VN Viettel phone `84323456789` (uncued) must NOT become a document
  {
    const std::string json = NativeParser::parseToJson(
        engine, "TRAN VAN BINH 10/10/1990 84323456789", "2026-08-20", "2026-01-10");
    CHECK(json.find("\"documentCode\":{\"status\":\"accepted\"") == std::string::npos,
          "Uncued Viettel phone 84323456789 must not be accepted as doc: " + json);
  }

  // 4. Tra Vinh CCCD in `8432...` range WITH explicit CCCD cue (`modelDocType == 1`)
  {
    const std::string json = NativeParser::parseToJson(
        engine, "LE THI HOA 12/05/2020 CCCD 84320512345", "2026-08-20", "2026-01-10");
    CHECK(json.find("084320512345") != std::string::npos,
          "Expected cued 84320512345 to yield padded 084320512345: " + json);
  }

  // 5. General child title + infant DOB is not a conflict: the DOB decides between CHD and INF
  {
    const std::string json = NativeParser::parseToJson(
        engine, "be NGUYEN GIA BAO 15/05/2025", "2026-08-20", "2026-01-10");
    CHECK(json.find("\"type\":{\"status\":\"accepted\",\"value\":\"INF\"") != std::string::npos,
          "Expected accepted INF from DOB: " + json);
    CHECK(json.find("PAX_TYPE_AGE_MISMATCH") == std::string::npos,
          "Child title must not conflict with an infant DOB: " + json);
  }

  // 6. Explicit INF with a child DOB, and a child title with an adult DOB, still go to review
  for (const char* text : {"INF NGUYEN GIA BAO 15/05/2022", "be gai TRAN NGOC HAN 15/05/2010"}) {
    const std::string json = NativeParser::parseToJson(engine, text, "2026-08-20", "2026-01-10");
    CHECK(json.find("PAX_TYPE_AGE_MISMATCH") != std::string::npos,
          "Expected PAX_TYPE_AGE_MISMATCH: " + json);
  }

  // 7. Column paste (names first, then dates or documents) -> values kept, sent to review
  for (const char* text : {"NGUYEN VAN AN\nTRAN THI BINH\nLE VAN CUONG\n15/03/1990\n20/07/1992\n01/12/1988",
                           "NGUYEN VAN AN\nTRAN THI BINH\n034090001234\n034192005678"}) {
    const std::string json = NativeParser::parseToJson(engine, text, "2026-08-20", "2026-01-10");
    CHECK(json.find("COLUMN_PASTE_REVIEW") != std::string::npos,
          "Expected COLUMN_PASTE_REVIEW: " + json);
    CHECK(json.find("\"birthday\":{\"status\":\"accepted\"") == std::string::npos &&
              json.find("\"documentCode\":{\"status\":\"accepted\"") == std::string::npos,
          "Column-pasted fields must not be accepted: " + json);
  }

  // 8. One passenger per block (name, then own date on the next line) is NOT a column paste
  {
    const std::string json = NativeParser::parseToJson(
        engine, "NGUYEN VAN AN\n15/03/1990\nTRAN THI BINH\n20/07/1992\nLE VAN CUONG\n01/12/1988",
        "2026-08-20", "2026-01-10");
    CHECK(json.find("COLUMN_PASTE_REVIEW") == std::string::npos,
          "Stacked passengers must not be flagged as column paste: " + json);
  }

  // 9. A 9-digit CMND (expired 2025-01-01) is never accepted on its own
  {
    const std::string json = NativeParser::parseToJson(
        engine, "DUONG GIA KHANH MR 04/08/1979 CMND 123456789", "2026-08-20", "2026-01-10");
    CHECK(json.find("\"documentCode\":{\"status\":\"review\",\"value\":\"123456789\"") != std::string::npos,
          "Expected CMND in review: " + json);
    CHECK(json.find("CMND_NO_LONGER_VALID") != std::string::npos, "Expected CMND_NO_LONGER_VALID: " + json);
  }

  // 10. `P` glued to a letter passport is ambiguous -> review, code kept, other reading offered
  {
    const std::string json = NativeParser::parseToJson(
        engine, "HOANG THI MAI MRS 12/05/1990 PB4567891", "2026-08-20", "2026-01-10");
    CHECK(json.find("\"documentCode\":{\"status\":\"review\",\"value\":\"PB4567891\"") != std::string::npos &&
              json.find("\"alternatives\":[\"B4567891\"]") != std::string::npos &&
              json.find("BARE_P_PASSPORT_AMBIGUOUS") != std::string::npos,
          "Expected ambiguous P prefix with alternative: " + json);
  }

  // 11. A name without date or document goes to review only when other passengers do have data
  {
    const std::string mixed = NativeParser::parseToJson(
        engine, "1. NGUYEN VAN AN MR 15/03/1990 001090123456\n2. TRAN THI BINH MS", "2026-08-20", "2026-01-10");
    CHECK(mixed.find("\"fullName\":{\"status\":\"accepted\",\"value\":\"NGUYEN VAN AN\"") != std::string::npos &&
              mixed.find("\"fullName\":{\"status\":\"review\",\"value\":\"TRAN THI BINH\"") != std::string::npos,
          "Expected only the name without data in review: " + mixed);
    const std::string namesOnly = NativeParser::parseToJson(
        engine, "1. NGUYEN VAN AN MR\n2. TRAN THI BINH MS", "2026-08-20", "2026-01-10");
    CHECK(namesOnly.find("\"fullName\":{\"status\":\"review\"") == std::string::npos,
          "A plain name list must stay accepted: " + namesOnly);
  }

  // 12. Gender not written: taken from an accepted CCCD, only suggested when the CCCD needs a check
  {
    const auto parse = [&](const char* text) {
      return NativeParser::parseToJson(engine, text, "2026-08-20", "2026-01-10");
    };
    const std::string male = parse("LE VAN HUNG 19/07/1991 CCCD 031091334455");
    CHECK(male.find("\"gender\":{\"status\":\"accepted\",\"value\":\"M\"") != std::string::npos &&
              male.find("\"source\":\"cccd\"") != std::string::npos &&
              male.find("CCCD_INFERRED_GENDER") == std::string::npos,
          "Expected accepted gender M from the CCCD: " + male);
    const std::string female = parse("PHAM THANH HOA 14/02/1994 CCCD 092194556677");
    CHECK(female.find("\"gender\":{\"status\":\"accepted\",\"value\":\"F\"") != std::string::npos,
          "Expected accepted gender F from the CCCD: " + female);
    const std::string wrongYear = parse("LE VAN HUNG 19/07/1985 CCCD 031091334455");
    CHECK(wrongYear.find("CCCD_DOB_MISMATCH") != std::string::npos &&
              wrongYear.find("\"gender\":{\"status\":\"review\",\"value\":\"M\"") != std::string::npos &&
              wrongYear.find("CCCD_INFERRED_GENDER") != std::string::npos,
          "A CCCD with a mismatched birth year must only suggest the gender: " + wrongYear);
    const std::string titled = parse("LE VAN HUNG MR 19/07/1991 CCCD 031191334455");
    CHECK(titled.find("CCCD_GENDER_MISMATCH") != std::string::npos &&
              titled.find("\"gender\":{\"status\":\"accepted\"") == std::string::npos,
          "A title that contradicts the CCCD must stay in review: " + titled);
  }

  std::cout << "[PASS] native_parser_test (12/12 regression checks)\n";
  return 0;
}
