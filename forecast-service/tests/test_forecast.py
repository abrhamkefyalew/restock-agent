import unittest

from app.forecast import forecast

BASE = {
    "sku": "SKU-TEST",
    "avgDailySales7d": 12,
    "avgDailySales30d": 10,
    "onHand": 40,
    "onOrder": 0,
    "leadTimeDays": 5,
    "history": [
        {"date": "2026-11-20", "unitsSold": 10, "promotionFlag": False},
        {"date": "2026-11-21", "unitsSold": 14, "promotionFlag": False},
        {"date": "2026-11-22", "unitsSold": 9, "promotionFlag": False},
        {"date": "2026-11-23", "unitsSold": 13, "promotionFlag": False},
        {"date": "2026-11-24", "unitsSold": 11, "promotionFlag": True},
        {"date": "2026-11-25", "unitsSold": 15, "promotionFlag": False},
        {"date": "2026-11-26", "unitsSold": 12, "promotionFlag": False},
    ],
}

FIELDS = (
    "sku",
    "baseDailyDemand",
    "trendPerDay",
    "weekdayFactor",
    "dailyDemand",
    "sigma",
    "leadTimeDays",
    "leadTimeDemand",
    "safetyStock",
    "reorderPoint",
    "daysOfCover",
    "projectedStockout",
    "stockoutRisk",
    "serviceLevelZ",
    "confidenceBand",
    "inputs",
)


class ForecastTests(unittest.TestCase):
    def test_returns_the_full_forecast_contract(self):
        result = forecast(BASE)
        for field in FIELDS:
            self.assertIn(field, result)
        self.assertEqual(result["sku"], "SKU-TEST")
        self.assertEqual(result["leadTimeDays"], 5)
        self.assertGreater(result["leadTimeDemand"], 0)
        self.assertGreaterEqual(result["stockoutRisk"], 0)
        self.assertLessEqual(result["stockoutRisk"], 1)

    def test_deep_stock_is_low_risk_with_long_cover(self):
        result = forecast({**BASE, "onHand": 100000})
        self.assertLess(result["stockoutRisk"], 0.01)
        self.assertGreater(result["daysOfCover"], 30)
        self.assertIsInstance(result["projectedStockout"], str)

    def test_promotion_lift_raises_forecast_demand(self):
        normal = forecast(BASE)
        promoted = forecast({**BASE, "promotionLift": 0.4})
        self.assertGreater(promoted["leadTimeDemand"], normal["leadTimeDemand"])
        self.assertGreater(promoted["baseDailyDemand"], normal["baseDailyDemand"])

    def test_weekday_factor_stays_bounded(self):
        result = forecast(BASE)
        self.assertGreaterEqual(result["weekdayFactor"], 0.5)
        self.assertLessEqual(result["weekdayFactor"], 1.5)


if __name__ == "__main__":
    unittest.main()
